import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ensureSocketDir,
  getSocketPath,
  hasExistingWorker,
  releaseServerLock,
  SocketClient,
  tryAcquireServerLock,
} from './socketClient';

describe('tryAcquireServerLock', () => {
  it('elects a server when no types worker is listening', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);

    try {
      expect(await tryAcquireServerLock()).toBe(true);
    } finally {
      await releaseServerLock();
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('does not elect another server while the lock is held', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);

    try {
      expect(await tryAcquireServerLock()).toBe(true);
      expect(await tryAcquireServerLock()).toBe(false);
    } finally {
      await releaseServerLock();
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });
});

describe('hasExistingWorker', () => {
  it('detects a listening types worker', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const server = createServer();

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      expect(await hasExistingWorker()).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('does not elect another server while a types worker is listening', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const server = createServer();

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      expect(await tryAcquireServerLock()).toBe(false);
    } finally {
      await releaseServerLock();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('reuses a types worker that starts while checking the endpoint', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const server = createServer();

    await ensureSocketDir();
    const serverStarted = new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        server.once('error', reject);
        server.listen(socketPath, resolve);
      }, 50);
    });

    try {
      expect(await tryAcquireServerLock()).toBe(false);
    } finally {
      await releaseServerLock();
      await serverStarted;
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });
});

describe('SocketClient', () => {
  it('retries the persistent connection while the server starts', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const server = createServer();
    const client = new SocketClient();
    let connectionCount = 0;

    await ensureSocketDir();
    const connectionAccepted = new Promise<void>((resolve) => {
      server.once('connection', () => {
        connectionCount += 1;
        resolve();
      });
    });
    const serverStarted = new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        server.once('error', reject);
        server.listen(socketPath, resolve);
      }, 50);
    });

    try {
      await client.connect(500);
      await connectionAccepted;
      expect(connectionCount).toBe(1);
    } finally {
      client.close();
      await serverStarted;
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('keeps multi-byte characters split across response chunks', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const error = 'markup — so';
    const server = createServer((socket) => {
      socket.once('data', (data) => {
        const { id } = JSON.parse(data.toString());
        const response = Buffer.from(
          `${JSON.stringify({ id, type: 'success', data: { success: true, error } })}\n`,
        );
        const splitAt = response.indexOf('—') + 1;
        socket.write(response.subarray(0, splitAt));
        setTimeout(() => socket.write(response.subarray(splitAt)), 10);
      });
    });
    const client = new SocketClient();

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await client.connect(500);
      const response = await client.sendRequest({
        projectPath: '',
        compilerOptions: {},
        resolvedVariantMap: [],
        dependencies: [],
        rootContextDir: '/',
        relativePath: '',
      });
      expect(response.error).toBe(error);
    } finally {
      client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('clears the request timeout when a response is received', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const server = createServer((socket) => {
      socket.once('data', (data) => {
        const { id } = JSON.parse(data.toString());
        socket.write(`${JSON.stringify({ id, type: 'success', data: { success: true } })}\n`);
      });
    });
    const client = new SocketClient();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await client.connect(500);
      setTimeoutSpy.mockClear();
      clearTimeoutSpy.mockClear();

      const response = await client.sendRequest({
        projectPath: '',
        compilerOptions: {},
        resolvedVariantMap: [],
        dependencies: [],
        rootContextDir: '/',
        relativePath: '',
      });
      expect(response.success).toBe(true);
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
      expect(clearTimeoutSpy).toHaveBeenCalledWith(setTimeoutSpy.mock.results[0].value);
    } finally {
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('rejects pending requests and clears timers when close() is called', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const server = createServer((socket) => {
      // Drain incoming data so EOF closes the server-side socket cleanly on client.close()
      socket.resume();
    });
    const client = new SocketClient();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await client.connect(500);
      setTimeoutSpy.mockClear();
      clearTimeoutSpy.mockClear();

      const pending = client.sendRequest({
        projectPath: '',
        compilerOptions: {},
        resolvedVariantMap: [],
        dependencies: [],
        rootContextDir: '/',
        relativePath: '',
      });

      const timer = setTimeoutSpy.mock.results[0].value;
      client.close();

      await expect(pending).rejects.toThrow('Socket client closed');
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timer);
    } finally {
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('rejects pending requests and clears timers when the server disconnects', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const server = createServer((socket) => {
      socket.once('data', () => {
        socket.end();
      });
    });
    const client = new SocketClient();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await client.connect(500);
      setTimeoutSpy.mockClear();
      clearTimeoutSpy.mockClear();

      const pending = client.sendRequest({
        projectPath: '',
        compilerOptions: {},
        resolvedVariantMap: [],
        dependencies: [],
        rootContextDir: '/',
        relativePath: '',
      });

      const timer = setTimeoutSpy.mock.results[0].value;

      await expect(pending).rejects.toThrow('Worker socket closed');
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timer);
    } finally {
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('ignores stale socket events after close() and reconnect()', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    let connectionIndex = 0;
    const server = createServer((socket) => {
      connectionIndex += 1;
      if (connectionIndex === 1) {
        // Keep the first connection half-open briefly so its close event fires after reconnect
        socket.on('end', () => {
          setTimeout(() => {
            socket.end();
          }, 30);
        });
      } else {
        socket.once('data', (data) => {
          const { id } = JSON.parse(data.toString());
          setTimeout(() => {
            socket.write(`${JSON.stringify({ id, type: 'success', data: { success: true } })}\n`);
          }, 60);
        });
      }
    });
    const client = new SocketClient();

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await client.connect(500);
      client.close();
      await client.connect(500);

      const response = await client.sendRequest({
        projectPath: '',
        compilerOptions: {},
        resolvedVariantMap: [],
        dependencies: [],
        rootContextDir: '/',
        relativePath: '',
      });
      expect(response.success).toBe(true);
    } finally {
      client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('rejects pending requests and clears timers on post-connect socket error', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const server = createServer((socket) => {
      socket.resume();
    });
    const client = new SocketClient();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await client.connect(500);
      setTimeoutSpy.mockClear();
      clearTimeoutSpy.mockClear();

      const pending = client.sendRequest({
        projectPath: '',
        compilerOptions: {},
        resolvedVariantMap: [],
        dependencies: [],
        rootContextDir: '/',
        relativePath: '',
      });

      const timer = setTimeoutSpy.mock.results[0].value;
      (client as unknown as { socket: { emit: (event: string, err: Error) => void } }).socket.emit(
        'error',
        new Error('Connection reset'),
      );

      await expect(pending).rejects.toThrow('Connection reset');
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timer);
    } finally {
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('cleans up timer and pending request if serialization or write fails', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    const server = createServer((socket) => {
      socket.resume();
    });
    const client = new SocketClient();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await client.connect(500);
      setTimeoutSpy.mockClear();
      clearTimeoutSpy.mockClear();

      const circular: Record<string, unknown> = {};
      circular.self = circular;
      await expect(
        client.sendRequest(circular as unknown as Parameters<SocketClient['sendRequest']>[0]),
      ).rejects.toThrow(TypeError);
      expect(setTimeoutSpy).not.toHaveBeenCalled();

      const writeSpy = vi
        .spyOn((client as unknown as { socket: { write: () => boolean } }).socket, 'write')
        .mockImplementationOnce(() => {
          throw new Error('Write failed');
        });

      await expect(
        client.sendRequest({
          projectPath: '',
          compilerOptions: {},
          resolvedVariantMap: [],
          dependencies: [],
          rootContextDir: '/',
          relativePath: '',
        }),
      ).rejects.toThrow('Write failed');

      expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
      expect(clearTimeoutSpy).toHaveBeenCalledWith(setTimeoutSpy.mock.results[0].value);
      writeSpy.mockRestore();
    } finally {
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('rejects sendRequest while connect() has not yet connected', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const client = new SocketClient();

    await ensureSocketDir();

    try {
      const connecting = client.connect(50, 10);
      await expect(
        client.sendRequest({
          projectPath: '',
          compilerOptions: {},
          resolvedVariantMap: [],
          dependencies: [],
          rootContextDir: '/',
          relativePath: '',
        }),
      ).rejects.toThrow('Not connected to worker socket');
      await expect(connecting).rejects.toThrow();
    } finally {
      client.close();
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('closes the previous socket and rejects pending requests when connect() is called again without close()', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    let connectionIndex = 0;
    const server = createServer((socket) => {
      connectionIndex += 1;
      if (connectionIndex === 1) {
        socket.resume();
      } else {
        socket.once('data', (data) => {
          const { id } = JSON.parse(data.toString());
          socket.write(`${JSON.stringify({ id, type: 'success', data: { success: true } })}\n`);
        });
      }
    });
    const client = new SocketClient();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await client.connect(500);
      setTimeoutSpy.mockClear();
      clearTimeoutSpy.mockClear();

      const pending = client.sendRequest({
        projectPath: '',
        compilerOptions: {},
        resolvedVariantMap: [],
        dependencies: [],
        rootContextDir: '/',
        relativePath: '',
      });
      const timer = setTimeoutSpy.mock.results[0].value;
      const pendingExpectation = expect(pending).rejects.toThrow('Socket client closed');

      await client.connect(500);

      await pendingExpectation;
      expect(clearTimeoutSpy).toHaveBeenCalledWith(timer);

      const response = await client.sendRequest({
        projectPath: '',
        compilerOptions: {},
        resolvedVariantMap: [],
        dependencies: [],
        rootContextDir: '/',
        relativePath: '',
      });
      expect(response.success).toBe(true);
    } finally {
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('cancels an in-flight connect() when close() is called', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const client = new SocketClient();

    await ensureSocketDir();

    try {
      const connecting = client.connect(5_000, 20);
      client.close();

      await expect(connecting).rejects.toThrow('Socket client closed');
      await expect(
        client.sendRequest({
          projectPath: '',
          compilerOptions: {},
          resolvedVariantMap: [],
          dependencies: [],
          rootContextDir: '/',
          relativePath: '',
        }),
      ).rejects.toThrow('Not connected to worker socket');
    } finally {
      client.close();
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });

  it('deduplicates concurrent connect() calls', async () => {
    const socketDir = await mkdtemp(join(tmpdir(), 'docs-infra-types-'));
    vi.stubEnv('MUI_DOCS_INFRA_SOCKET_DIR', socketDir);
    const socketPath = getSocketPath();
    let connectionCount = 0;
    const server = createServer((socket) => {
      connectionCount += 1;
      socket.on('data', (data) => {
        const { id } = JSON.parse(data.toString());
        socket.write(`${JSON.stringify({ id, type: 'success', data: { success: true } })}\n`);
      });
    });
    const client = new SocketClient();

    await ensureSocketDir();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });

    try {
      await Promise.all([client.connect(500), client.connect(500)]);
      expect(connectionCount).toBe(1);

      const response = await client.sendRequest({
        projectPath: '',
        compilerOptions: {},
        resolvedVariantMap: [],
        dependencies: [],
        rootContextDir: '/',
        relativePath: '',
      });
      expect(response.success).toBe(true);
    } finally {
      client.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await rm(socketDir, { recursive: true, force: true });
      vi.unstubAllEnvs();
    }
  });
});

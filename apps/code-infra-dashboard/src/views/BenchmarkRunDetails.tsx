'use client';

import * as React from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Paper from '@mui/material/Paper';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha } from '@mui/material/styles';
import type { SxProps, Theme } from '@mui/material/styles';
import { fetchCiReport, isBenchmarkRunUpload } from '@/utils/fetchCiReport';
import {
  analyzeRun,
  benchmarkTable,
  changeTone,
  formatDuration,
  formatPrecisionDetail,
  precisionTone,
  formatRounds,
  runReportFootnote,
} from '@mui/internal-benchmark/runReport';
import type {
  BenchmarkAnalysis,
  BenchmarkRunReport,
  BenchmarkTableColumn,
  BenchmarkTableRow,
  Tone,
} from '@mui/internal-benchmark/runReport';
import Heading from '../components/Heading';
import ReportHeader from '../components/ReportHeader';
import ErrorDisplay from '../components/ErrorDisplay';

/** A cell's colors: a tinted background where something needs a look, so the eye finds it. */
function toneSx(tone: Tone): SxProps<Theme> {
  if (tone === 'none') {
    return { color: 'text.secondary' };
  }
  if (tone === 'faintSuccess') {
    return { color: 'success.main' };
  }
  return (theme) => ({
    color: theme.palette[tone].main,
    bgcolor: alpha(theme.palette[tone].main, 0.12),
  });
}

// Fixed widths per kind of column, so the columns of every benchmark's table line up. The label
// column takes what the page has left, down to its minimum, past which the table scrolls sideways.
const COLUMN_WIDTHS: Record<BenchmarkTableColumn['kind'], number> = {
  label: 160,
  value: 120,
  comparison: 280,
  precision: 110,
};

/** A table cell's color: a comparison by its change, a precision by whether a regression could hide. */
function cellSx(row: BenchmarkTableRow, column: BenchmarkTableColumn): SxProps<Theme> | undefined {
  const comparison =
    column.comparison === undefined ? undefined : row.comparisons[column.comparison];
  if (!comparison) {
    return undefined;
  }
  return toneSx(column.kind === 'comparison' ? changeTone(comparison) : precisionTone(comparison));
}

function BenchmarkTable({ analysis }: { analysis: BenchmarkAnalysis }) {
  const { benchmark } = analysis;
  const { columns, rows } = benchmarkTable(analysis, { precision: true });
  const alignOf = (column: number) => (columns[column].kind === 'value' ? 'right' : undefined);
  const minWidth = columns.reduce((sum, column) => sum + COLUMN_WIDTHS[column.kind], 0);

  return (
    <Box sx={{ mb: 4 }}>
      <Typography variant="subtitle1" component="h3">
        {benchmark.name}{' '}
        <Typography component="span" variant="body2" color="text.secondary">
          {benchmark.file} ·{' '}
          <Tooltip
            title={
              benchmark.sampling?.timedOut
                ? 'Still unresolved when the timeout stopped sampling'
                : 'Rounds past the sample size were added while a difference was unresolved'
            }
          >
            <span>
              {formatRounds(benchmark, { timedOut: false })}
              {benchmark.sampling?.timedOut ? (
                <React.Fragment>
                  {' · '}
                  <Box component="span" sx={{ color: 'warning.main' }}>
                    timed out
                  </Box>
                </React.Fragment>
              ) : null}
            </span>
          </Tooltip>
        </Typography>
      </Typography>
      {/* Only the table scrolls sideways on a narrow screen; the heading above it stays put. */}
      <TableContainer sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={{ tableLayout: 'fixed', width: '100%', minWidth }}>
          <colgroup>
            {columns.map((column, index) => (
              <col
                key={index}
                style={column.kind === 'label' ? undefined : { width: COLUMN_WIDTHS[column.kind] }}
              />
            ))}
          </colgroup>
          <TableHead>
            <TableRow>
              {columns.map(({ header, kind }, column) => (
                <TableCell key={column} align={alignOf(column)}>
                  {kind === 'precision' ? (
                    <Tooltip title="The smallest change this run could still have missed: the interval's half-width. Red when a regression the alarm would raise could hide in it.">
                      <span>{header}</span>
                    </Tooltip>
                  ) : (
                    header
                  )}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key}>
                {row.cells.map((cell, column) => {
                  const { kind, comparison } = columns[column];
                  const pinned = comparison === undefined ? undefined : row.comparisons[comparison];
                  return (
                    <TableCell
                      key={column}
                      align={alignOf(column)}
                      sx={cellSx(row, columns[column])}
                    >
                      {kind === 'precision' && pinned ? (
                        <Tooltip title={formatPrecisionDetail(pinned, row.definition)}>
                          <span>{cell}</span>
                        </Tooltip>
                      ) : (
                        cell
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

export default function BenchmarkRunDetails() {
  const params = useParams<{ owner: string; repo: string }>();
  const searchParams = useSearchParams();

  if (!params.owner || !params.repo) {
    throw new Error('Missing required path parameters');
  }

  const repo = `${params.owner}/${params.repo}`;
  const sha = searchParams.get('sha');
  const prNumber = searchParams.get('prNumber');

  const {
    data: report,
    isLoading,
    error,
  } = useQuery<BenchmarkRunReport | null>({
    queryKey: ['benchmark-run-report', repo, sha],
    queryFn: async () => {
      const upload = await fetchCiReport(repo, sha!, 'benchmark.json');
      return upload && isBenchmarkRunUpload(upload) ? upload.report : null;
    },
    retry: 1,
    enabled: Boolean(sha),
  });

  const analyses = React.useMemo(() => (report ? analyzeRun(report) : []), [report]);

  if (!sha) {
    return (
      <React.Fragment>
        <Heading level={1}>Benchmark run</Heading>
        <Paper elevation={2} sx={{ p: 3 }}>
          <Typography color="error">Missing required &quot;sha&quot; query parameter.</Typography>
        </Paper>
      </React.Fragment>
    );
  }

  // The run measured its own baseline, so it is one of the report's builds rather than a separately
  // fetched report.
  const baseline = report?.builds.baseline;

  return (
    <React.Fragment>
      <Heading level={1}>Benchmark run</Heading>

      <ReportHeader
        repo={repo}
        sha={sha}
        baseSha={baseline?.sha ?? null}
        prNumber={prNumber ? Number(prNumber) : undefined}
        baseRef={baseline?.label}
      />

      <Paper elevation={2} sx={{ p: 3, mb: 3 }}>
        {isLoading && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <CircularProgress size={16} />
            <Typography>Loading benchmark report…</Typography>
          </Box>
        )}

        {error && <ErrorDisplay title="Error loading benchmark report" error={error as Error} />}

        {!isLoading && !error && !report && (
          <Alert severity="info">No benchmark report found for this commit.</Alert>
        )}

        {analyses
          .filter((analysis) => analysis.benchmark.error)
          .map(({ benchmark }) => (
            <Alert key={benchmark.name} severity="warning" sx={{ mb: 2 }}>
              <strong>{benchmark.name}</strong>: {benchmark.error}
            </Alert>
          ))}

        {analyses
          .filter((analysis) => !analysis.benchmark.error)
          .map((analysis) => (
            <BenchmarkTable key={analysis.benchmark.name} analysis={analysis} />
          ))}

        {report && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              {runReportFootnote()}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {report.durationMs !== undefined && `Ran ${formatDuration(report.durationMs)} · `}
              {report.environment.browser} on {report.environment.platform}/
              {report.environment.arch}
              {report.environment.launchArgs.length > 0 &&
                ` · ${report.environment.launchArgs.join(' ')}`}
            </Typography>
          </Box>
        )}
      </Paper>
    </React.Fragment>
  );
}

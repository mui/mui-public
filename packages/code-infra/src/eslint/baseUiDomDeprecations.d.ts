export {};

declare global {
  interface Element {
    // Merged overloads take precedence, so keep the native overloads and their order.
    /** @deprecated Use closest(node, selector) from `@base-ui/utils/shadowDom`. */
    closest<K extends keyof HTMLElementTagNameMap>(selector: K): HTMLElementTagNameMap[K] | null;
    /** @deprecated Use closest(node, selector) from `@base-ui/utils/shadowDom`. */
    closest<K extends keyof SVGElementTagNameMap>(selector: K): SVGElementTagNameMap[K] | null;
    /** @deprecated Use closest(node, selector) from `@base-ui/utils/shadowDom`. */
    closest<K extends keyof MathMLElementTagNameMap>(
      selector: K,
    ): MathMLElementTagNameMap[K] | null;
    /** @deprecated Use closest(node, selector) from `@base-ui/utils/shadowDom`. */
    closest<E extends Element = Element>(selectors: string): E | null;
  }
  interface Node {
    /** @deprecated Use contains(parent, child) from `@base-ui/utils/shadowDom`. */
    contains(other: Node | null): boolean;
  }
  interface DocumentOrShadowRoot {
    /** @deprecated Use activeElement(doc) from `@base-ui/utils/shadowDom`. */
    readonly activeElement: Element | null;
  }
}

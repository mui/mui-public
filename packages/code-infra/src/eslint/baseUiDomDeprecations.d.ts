export {};

declare global {
  interface Element {
    /** @deprecated Use closest(node, selector) from @base-ui/utils/shadowDom. */
    closest(selectors: string): Element | null;
  }
  interface Node {
    /** @deprecated Use contains(parent, child) from @base-ui/utils/shadowDom. */
    contains(other: Node | null): boolean;
  }
  interface DocumentOrShadowRoot {
    /** @deprecated Use activeElement(doc) from @base-ui/utils/shadowDom. */
    readonly activeElement: Element | null;
  }
}

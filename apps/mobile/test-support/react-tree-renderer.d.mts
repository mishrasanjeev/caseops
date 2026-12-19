import type React from "react";

export interface RenderedNode {
  type: string;
  props: Record<string, any>;
  children: Array<RenderedNode | string>;
}

export interface TreeHarness {
  readonly root: RenderedNode | null;
  textContent(node?: RenderedNode | null): string;
  findAll(predicate: (node: RenderedNode) => boolean): RenderedNode[];
  findAllByType(type: string): RenderedNode[];
  findAllByTestId(testID: string): RenderedNode[];
  queryByTestId(testID: string): RenderedNode | null;
  findByTestId(testID: string): RenderedNode;
  findAllByText(matcher: string | RegExp): RenderedNode[];
  queryByText(matcher: string | RegExp): RenderedNode | null;
  findByText(matcher: string | RegExp): RenderedNode;
  findPressableByLabel(matcher: string | RegExp): RenderedNode | null;
  press(nodeOrTestId: RenderedNode | string): Promise<void>;
  changeText(nodeOrTestId: RenderedNode | string, value: string): Promise<void>;
  rerender(nextElement: React.ReactElement): void;
  flush(ticks?: number): Promise<void>;
  unmount(): void;
}

export function renderTree(initialElement: React.ReactElement): TreeHarness;

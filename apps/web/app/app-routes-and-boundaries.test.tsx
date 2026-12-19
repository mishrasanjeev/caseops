import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { imageResponseMock, nativeAssociationResponseMock } = vi.hoisted(() => ({
  imageResponseMock: vi.fn((element: unknown, options: unknown) => ({
    kind: "ImageResponse",
    element,
    options,
  })),
  nativeAssociationResponseMock: vi.fn((kind: string) => new Response(JSON.stringify({ kind }), { status: 200 })),
}));

vi.mock("next/og", () => ({
  ImageResponse: function ImageResponse(element: unknown, options: unknown) {
    return imageResponseMock(element, options);
  },
}));

vi.mock("@/lib/native-association.server", () => ({
  nativeAssociationResponse: nativeAssociationResponseMock,
}));

import AppSegmentError from "@/app/app/error";
import AppSegmentLoading from "@/app/app/loading";
import MatterNotFound from "@/app/app/matters/[id]/not-found";
import NotFound from "@/app/not-found";
import Icon, { contentType as iconContentType, runtime as iconRuntime, size as iconSize } from "@/app/icon";
import OgImage, { alt as ogAlt, contentType as ogContentType, runtime as ogRuntime, size as ogSize } from "@/app/opengraph-image";
import { GET as getLlms } from "@/app/llms.txt/route";
import { GET as getLlmsFull } from "@/app/llms-full.txt/route";
import { dynamic as assetlinksDynamic, GET as getAssetlinks } from "@/app/.well-known/assetlinks.json/route";
import { dynamic as aasaDynamic, GET as getAasa } from "@/app/.well-known/apple-app-site-association/route";

describe("App route boundaries, metadata icons, llms endpoints, and well-known routes", () => {
  beforeEach(() => {
    imageResponseMock.mockClear();
    nativeAssociationResponseMock.mockClear();
  });

  it("renders AppSegmentError with message, digest, reset button, and fallback copy when message is empty", async () => {
    const user = userEvent.setup();
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const reset = vi.fn();

    const err = Object.assign(new Error("Render crash"), { digest: "ERR-9876" });
    const { rerender } = render(<AppSegmentError error={err} reset={reset} />);

    expect(screen.getByText("Something went wrong in your workspace")).toBeInTheDocument();
    expect(screen.getByText("Render crash")).toBeInTheDocument();
    expect(screen.getByText("ERR-9876")).toBeInTheDocument();
    await user.click(screen.getByTestId("error-boundary-reset"));
    expect(reset).toHaveBeenCalledTimes(1);

    rerender(<AppSegmentError error={new Error("")} reset={reset} />);
    expect(screen.getByText(/An unexpected error stopped this screen/)).toBeInTheDocument();
    expect(screen.queryByText(/Reference:/)).not.toBeInTheDocument();
    consoleSpy.mockRestore();
  });

  it("renders AppSegmentLoading, root NotFound, and MatterNotFound", () => {
    const { unmount } = render(<AppSegmentLoading />);
    expect(screen.getByRole("status", { name: "Loading workspace" })).toHaveAttribute("aria-busy", "true");
    unmount();

    const nf = render(<NotFound />);
    expect(screen.getByRole("heading", { name: /This page isn't on the matter graph/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to site" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Open workspace" })).toHaveAttribute("href", "/app");
    nf.unmount();

    render(<MatterNotFound />);
    expect(screen.getByText("Matter not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to matter portfolio" })).toHaveAttribute("href", "/app/matters");
  });

  it("builds Icon and OgImage edge PNG responses with expected dimensions", async () => {
    expect(iconRuntime).toBe("edge");
    expect(iconSize).toEqual({ width: 32, height: 32 });
    expect(iconContentType).toBe("image/png");
    const iconRes = Icon() as unknown as { kind: string; options: { width: number; height: number } };
    expect(iconRes.kind).toBe("ImageResponse");
    expect(iconRes.options).toEqual({ width: 32, height: 32 });

    expect(ogRuntime).toBe("edge");
    expect(ogSize).toEqual({ width: 1200, height: 630 });
    expect(ogContentType).toBe("image/png");
    expect(ogAlt).toContain("CaseOps");
    const ogRes = (await OgImage()) as unknown as { kind: string; options: { width: number; height: number } };
    expect(ogRes.kind).toBe("ImageResponse");
    expect(ogRes.options).toEqual({ width: 1200, height: 630 });
  });

  it("serves /llms.txt and /llms-full.txt as cacheable public markdown", async () => {
    const res = getLlms();
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toContain("public");
    expect(await res.text()).toContain("CaseOps");

    const fullRes = getLlmsFull();
    expect(fullRes.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(await fullRes.text()).toContain("Indian Legal Operating System");
  });

  it("delegates .well-known assetlinks.json and apple-app-site-association to nativeAssociationResponse", async () => {
    expect(assetlinksDynamic).toBe("force-dynamic");
    expect(aasaDynamic).toBe("force-dynamic");

    const r1 = getAssetlinks();
    expect(nativeAssociationResponseMock).toHaveBeenCalledWith("assetlinks");
    expect(await r1.json()).toEqual({ kind: "assetlinks" });

    const r2 = getAasa();
    expect(nativeAssociationResponseMock).toHaveBeenCalledWith("appleAppSiteAssociation");
    expect(await r2.json()).toEqual({ kind: "appleAppSiteAssociation" });
  });
});

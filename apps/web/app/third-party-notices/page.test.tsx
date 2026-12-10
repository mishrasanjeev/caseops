import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import sitemap from "@/app/sitemap";

import notices from "./notices.json";
import ThirdPartyNoticesPage, { metadata } from "./page";

const webRoot = process.cwd();
const repoRoot = path.resolve(webRoot, "../..");
const publicRoot = path.join(webRoot, "public/third-party-notices");
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const allNotices = notices.components.flatMap((component) =>
  component.notices.map((notice) => ({ component, notice })),
);

describe("third-party license notices", () => {
  it("has noindex metadata and stays outside the public sitemap", () => {
    expect(metadata.title).toBe("Third-party notices");
    expect(metadata.alternates).toEqual({ canonical: "/third-party-notices" });
    expect(metadata.robots).toEqual({ index: false, follow: true, googleBot: { index: false, follow: true } });
    expect(metadata.openGraph).toMatchObject({ title: metadata.title, url: "/third-party-notices", description: metadata.description });
    expect(sitemap().some((entry) => new URL(entry.url).pathname.startsWith("/third-party-notices"))).toBe(false);
  });

  it("renders one heading, twenty-five named components and thirty-one full notices", () => {
    render(<ThirdPartyNoticesPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Third-party notices");
    const article = screen.getByRole("article");
    expect(within(article).getAllByRole("heading", { level: 2 })).toHaveLength(25);
    expect(article.querySelectorAll("details")).toHaveLength(31);
    for (const { component, notice } of allNotices) {
      const section = document.getElementById(component.id)!;
      expect(section).toHaveTextContent(component.packageName);
      expect(section).toHaveTextContent(`Version ${component.version}`);
      const link = within(section).getByRole("link", { name: `Download ${component.name} ${notice.license} notice` });
      expect(link).toHaveAttribute("href", `/third-party-notices/${notice.filename}`);
      expect(link).toHaveAttribute("download", notice.filename);
      expect(link).toHaveClass("focus-visible:outline");
      const detail = Array.from(section.querySelectorAll("details")).find((element) =>
        element.querySelector("summary")!.textContent === `Read full ${notice.license} notice`,
      )!;
      expect(detail.querySelector("pre")!.textContent).toBe(notice.text);
      expect(detail.querySelector("pre")).toHaveClass("whitespace-pre-wrap");
    }
  });

  it("offers one accessible footer link without adding forms or telemetry", () => {
    render(<ThirdPartyNoticesPage />);
    const footer = screen.getByRole("contentinfo");
    const link = within(footer).getByRole("link", { name: "Third-party notices" });
    expect(link).toHaveAttribute("href", "/third-party-notices");
    expect(link).toHaveClass("focus-visible:outline");
    expect(document.querySelectorAll("form, input, textarea")).toHaveLength(0);
    expect(document.querySelectorAll('script[src*="google-analytics"], script[src*="googletagmanager"]')).toHaveLength(0);
    expect(screen.getByRole("main")).not.toHaveTextContent(/all licenses (?:approved|compliant)|production image|server image/i);
  });

  it("binds each notice to installed packages and reviewed runtime or build-tool inputs", () => {
    expect(notices.components.map(({ packageName, version }) => [packageName, version])).toEqual([
      ["@fontsource/atkinson-hyperlegible", "5.2.8"],
      ["@fontsource/jetbrains-mono", "5.2.8"],
      ["@fontsource/libre-caslon-text", "5.2.7"],
      ["@fontsource-variable/geist", "5.3.1"],
      ["@fontsource-variable/newsreader", "5.3.1"],
      ["pako", "1.0.11"],
      ["qrcode.react", "4.2.0"],
      ["node", "22.23.5"],
      ["next", "16.4.6"],
      ["liberation-fonts", "2.1.5"],
      ["NotoSansDevanagari", "2.002"],
      ["NotoSans", "2.008"],
      ["NotoSansGujarati", "2.101"],
      ["NotoSansTamil", "2.002"],
      ["NotoSansTelugu", "2.001"],
      ["NotoSansKannada", "2.002"],
      ["NotoSansBengali", "2.002"],
      ["NotoSansMalayalam", "2.101"],
      ["NotoSansGurmukhi", "2.002"],
      ["uharfbuzz", "0.57.0"],
      ["picomatch", "4.0.7-caseops.1"],
      ["@npmcli/arborist", "9.9.3"],
      ["vite", "8.2.6"],
      ["rolldown", "1.2.19"],
      ["undici", "7.30.2"],
    ]);
    const apiVersions: Record<string, string> = {
      "liberation-fonts": "2.1.5", NotoSansDevanagari: "2.002", NotoSans: "2.008", uharfbuzz: "0.57.0",
      NotoSansGujarati: "2.101", NotoSansTamil: "2.002", NotoSansTelugu: "2.001", NotoSansKannada: "2.002", NotoSansBengali: "2.002", NotoSansMalayalam: "2.101", NotoSansGurmukhi: "2.002",
    };
    for (const component of notices.components) {
      if (component.packageName === "@npmcli/arborist") {
        // Arborist belongs to the separately verified bundled npm installer,
        // rather than the application's node_modules. Native npm and producer
        // tests bind its shipped bytes to this exact official source input.
        const source = JSON.parse(readFileSync(path.join(repoRoot,
          "license-policy/upstream/_npmcli_arborist_9.9.3/upstream-package.json"), "utf8"));
        expect(source.name).toBe(component.packageName);
        expect(source.version).toBe(component.version);
        continue;
      }
      if (Object.hasOwn(apiVersions, component.packageName)) {
        expect(component.version).toBe(apiVersions[component.packageName]);
        continue;
      }
      if (component.packageName === "node") {
        expect(readFileSync(path.join(webRoot, "Dockerfile"), "utf8")).toContain("FROM node:22.23.5-alpine AS trusted-base");
        continue;
      }
      const installed = JSON.parse(readFileSync(path.join(repoRoot, "node_modules", component.packageName, "package.json"), "utf8"));
      expect(installed.name).toBe(component.packageName);
      expect(installed.version).toBe(component.version);
    }
  });

  it("keeps an exact notice-file inventory and binds the parent-owned byte-preservation rule", () => {
    expect(readdirSync(publicRoot).filter((name) => name !== ".gitattributes").sort()).toEqual(allNotices.map(({ notice }) => notice.filename).sort());
    expect(readFileSync(path.join(repoRoot, ".gitattributes"), "utf8")).toContain("apps/web/public/third-party-notices/** -text");
  });

  it("independently pins the bundled QR generator to its retained exact upstream license", () => {
    const component = notices.components.find(({ packageName }) => packageName === "qrcode.react")!;
    expect(component.notices).toHaveLength(2);
    expect(component.notices.find(({ license }) => license === "ISC")).toMatchObject({
      sourceFile: "LICENSE",
      sourceUrl: "https://raw.githubusercontent.com/zpao/qrcode.react/v4.2.0/LICENSE",
      sha256: "908a4454d01d77cd6a0ae1eea0bafaa74a2e3befdbc4b7b714de2499a22351ce",
    });
    const notice = component.notices.find(({ license }) => license === "MIT")!;
    expect(notice).toMatchObject({
      sourceFile: "src/third-party/qrcodegen/LICENSE",
      sourceUrl: "https://raw.githubusercontent.com/zpao/qrcode.react/v4.2.0/src/third-party/qrcodegen/LICENSE",
      retainedSource: "license-policy/upstream/qrcode.react_4.2.0/qrcodegen-LICENSE.txt",
      filename: "qrcode.react-4.2.0-Nayuki-MIT-LICENSE.txt",
      sha256: "ba5a977288ff7463c51ea0cc5bf5a34372707985655c1ccc054f2a0caa3d9bff",
    });
    const original = readFileSync(path.join(repoRoot, "license-policy/upstream/qrcode.react_4.2.0/qrcodegen-LICENSE.txt"));
    expect(sha256(original)).toBe("ba5a977288ff7463c51ea0cc5bf5a34372707985655c1ccc054f2a0caa3d9bff");
    expect(notice.text).toBe(original.toString("utf8"));
    const bundled = readFileSync(path.join(repoRoot, "node_modules/qrcode.react/lib/esm/index.js"), "utf8");
    expect(bundled).toContain("Copyright (c) Project Nayuki.");
    expect(bundled).toContain("SPDX-License-Identifier: MIT");
    expect(readFileSync(path.join(repoRoot, ".gitattributes"), "utf8")).toContain("license-policy/upstream/** -text");
  });

  it("pins the shipping Node license to the immutable upstream source", () => {
    const component = notices.components.find(({ packageName }) => packageName === "node")!;
    expect(component.version).toBe("22.23.5");
    expect(component.notices).toHaveLength(1);
    expect(component.notices[0]).toMatchObject({
      sourceFile: "LICENSE",
      sourceUrl: "https://raw.githubusercontent.com/nodejs/node/v22.23.5/LICENSE",
      retainedSource: "license-policy/upstream/node_22.23.5/LICENSE",
      filename: "node-22.23.5-LICENSE.txt",
      sha256: "c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4",
    });
    const original = readFileSync(path.join(repoRoot, "license-policy/upstream/node_22.23.5/LICENSE"));
    expect(original).toHaveLength(145485);
    expect(sha256(original)).toBe("c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4");
    expect(component.notices[0].text).toBe(original.toString("utf8"));
  });

  it("retains the exact patched Next license in the public notice and installed runtime", () => {
    const component = notices.components.find(({ packageName }) => packageName === "next")!;
    expect(component.version).toBe("16.4.6");
    expect(component.notices).toHaveLength(1);
    expect(component.notices[0]).toMatchObject({
      license: "MIT", sourceFile: "license.md",
      sourceUrl: "https://raw.githubusercontent.com/vercel/next.js/54b876b6b161b0ecda19562eb264bec637e60d6d/license.md",
      retainedSource: "license-policy/upstream/next_16.4.6/LICENSE.md",
      filename: "next-16.4.6-LICENSE.txt",
      sha256: "ee765244e2d59f5234d474f62e0766fa0c8b99af967fdd4c0cb8dcb0c76ea224",
    });
    const retained = readFileSync(path.join(repoRoot, "license-policy/upstream/next_16.4.6/LICENSE.md"));
    expect(retained).toHaveLength(1079);
    expect(sha256(retained)).toBe("ee765244e2d59f5234d474f62e0766fa0c8b99af967fdd4c0cb8dcb0c76ea224");
    expect(component.notices[0].text).toBe(retained.toString("utf8"));
    expect(readFileSync(path.join(repoRoot, "node_modules/next/license.md"))).toEqual(retained);
    expect(readFileSync(path.join(publicRoot, "next-16.4.6-LICENSE.txt"))).toEqual(retained);
  });

  it("pins PDF fonts and both shaping-engine licences to separate original API sources", () => {
    const expected = [
      ["liberation-fonts", "OFL-1.1", "93fed46019c38bbe566b479d22148e2e8a1e85ada614accb0211c37b2c61c19b"],
      ["NotoSansDevanagari", "OFL-1.1", "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb"],
      ["NotoSans", "OFL-1.1", "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb"],
      ["NotoSansGujarati", "OFL-1.1", "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb"],
      ["NotoSansTamil", "OFL-1.1", "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb"],
      ["NotoSansTelugu", "OFL-1.1", "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb"],
      ["NotoSansKannada", "OFL-1.1", "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb"],
      ["NotoSansBengali", "OFL-1.1", "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb"],
      ["NotoSansMalayalam", "OFL-1.1", "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb"],
      ["NotoSansGurmukhi", "OFL-1.1", "0dab92d0544f7b233403f14b84a663bdbfa746982eda629e7f4f9ffe1b036feb"],
      ["uharfbuzz", "Apache-2.0", "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4"],
      ["uharfbuzz", "Old MIT", "ba8f810f2455c2f08e2d56bb49b72f37fcf68f1f4fade38977cfd7372050ad64"],
    ];
    for (const [packageName, license, digest] of expected) {
      const component = notices.components.find((item) => item.packageName === packageName)!;
      const notice = component.notices.find((item) => item.license === license)!;
      expect(notice.sha256).toBe(digest);
      expect("retainedSource" in notice).toBe(true);
      const retained = "retainedSource" in notice ? notice.retainedSource : undefined;
      if (typeof retained !== "string") throw Error("Missing independent retained source");
      const source = readFileSync(path.join(repoRoot, retained));
      expect(sha256(source)).toBe(digest);
      expect(notice.text).toBe(source.toString("utf8"));
    }
    const project = readFileSync(path.join(repoRoot, "apps/api/pyproject.toml"), "utf8");
    const lock = readFileSync(path.join(repoRoot, "apps/api/uv.lock"), "utf8");
    expect(project).toContain('"uharfbuzz==0.57.0"');
    expect(lock).toMatch(/name = "uharfbuzz"\s+version = "0\.57\.0"/);
    const fonts = JSON.parse(readFileSync(path.join(repoRoot, "apps/api/vendor/pdf-fonts-20261104/SOURCE-AND-LICENSE.json"), "utf8"));
    expect(fonts.liberation_commit).toBe("4b0192046158094654e865245832c66d2104219e");
    expect(fonts.noto_commit).toBe("ffebf8c1ee449e544955a7e813c54f9b73848eac");
    expect(Object.keys(fonts.font_metadata)).toHaveLength(32);
  });

  for (const { component, notice } of allNotices) {
    it(`${component.packageName} ${notice.license} preserves original bytes, authors and full text`, () => {
      const retained = "retainedSource" in notice ? notice.retainedSource : undefined;
      const installed = typeof retained === "string"
        ? readFileSync(path.join(repoRoot, retained))
        : component.packageName === "node"
        ? readFileSync(path.join(repoRoot, "license-policy/upstream/node_22.23.5/LICENSE"))
        : component.packageName === "qrcode.react" && notice.license === "MIT"
        ? readFileSync(path.join(repoRoot, "license-policy/upstream/qrcode.react_4.2.0/qrcodegen-LICENSE.txt"))
        : readFileSync(path.join(repoRoot, "node_modules", component.packageName, notice.sourceFile));
      let original = installed;
      if (notice.license === "Zlib") {
        const start = installed.indexOf(Buffer.from("// (C)"));
        expect(start).toBeGreaterThan(0);
        let end = start;
        while (installed.subarray(end, end + 2).equals(Buffer.from("//"))) {
          const newline = installed.indexOf(10, end);
          expect(newline).toBeGreaterThan(end);
          end = newline + 1;
        }
        original = installed.subarray(start, end);
        expect(original.toString()).toContain("3. This notice may not be removed or altered from any source distribution.");
      }
      const download = readFileSync(path.join(publicRoot, notice.filename));
      expect(download.equals(original)).toBe(true);
      expect(notice.text).toBe(original.toString("utf8"));
      expect(notice.sha256).toBe(sha256(original));
      expect(sha256(download)).toBe(notice.sha256);
    });
  }
});

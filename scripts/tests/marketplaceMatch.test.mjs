import assert from "node:assert/strict";
import { describe, it } from "node:test";

function norm(s) {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchesProject(res, project) {
  const nSlug = norm(project.slug);
  const nTitle = norm(project.title);
  const nModId = norm(res.modId);
  const nName = norm(res.name);
  const nFile = norm(res.fileName);

  if (nSlug && nModId && (nModId === nSlug || nModId.replace(/mod$/, "") === nSlug)) {
    return true;
  }
  if (nTitle && nName && nName === nTitle) return true;
  if (nSlug.length >= 4 && nFile.includes(nSlug)) return true;
  if (nTitle.length >= 5 && nName.includes(nTitle)) return true;
  return false;
}

describe("marketplaceMatch", () => {
  const sample = [
    { fileName: "sodium-fabric-0.6.0.jar", modId: "sodium", name: "Sodium" },
    { fileName: "iris-1.8.0.jar", modId: "iris", name: "Iris Shaders" },
  ];

  it("matches by modId/slug", () => {
    assert.equal(matchesProject(sample[0], { slug: "sodium", title: "Sodium" }), true);
  });

  it("matches by title", () => {
    assert.equal(matchesProject(sample[1], { slug: "iris-shaders", title: "Iris Shaders" }), true);
  });

  it("does not match unrelated project", () => {
    assert.equal(matchesProject(sample[0], { slug: "lithium", title: "Lithium" }), false);
  });
});

'use strict';
// Compatibility targets are package paths, never a second authoring tree.
const path = require('node:path').posix;
const sources = {
  'reference/architecture.md':'architecture.mdx',
  'reference/super-agent.md':'engineering/super-agent.mdx',
  'reference/governance.md':'engineering/governance.mdx',
  'reference/project.md':'workbench/project.mdx',
  'reference/architecture-design.md':'workbench/architecture-design.mdx',
  'reference/behavior-workspace.md':'workbench/behavior-workspace.mdx',
  'start/web-console.md':'workbench/web-console.mdx',
  'start/mcp.md':'hosts/mcp.mdx',
  'ops/rust-cloud.md':'hosts/rust-cloud.mdx',
  'guides/git.md':'collaboration/git.mdx',
  'guides/collaboration.md':'collaboration/authority.mdx',
  'guides/doc-driven.md':'engineering/workflow.mdx',
  'guides/documentation.md':'knowledge/maintenance.mdx',
  'ops/development.md':'delivery/development.mdx',
  'ops/releasing.md':'delivery/releasing.mdx',
  'ops/publishing.md':'delivery/publishing.mdx',
  'ops/ui-sources.md':'workbench/ui-sources.mdx'
};
const targets = new Map(Object.entries(sources).map(([out,src])=>[src,out]));
function packageBody(file, raw) {
  const body=raw.replace(/\r\n/g,'\n').replace(/^---\n[\s\S]*?\n---\n/,'');
  return body.replace(/\]\(([^)#]+)(#[^)]*)?\)/g,(all,rel,anchor='')=>{
    if(/^https?:/.test(rel))return all;
    const src=path.normalize(path.join(path.dirname(sources[file]),rel));
    const dest=targets.get(src);
    if(!dest) return all;
    return `](${path.relative(path.dirname(file),dest)}${anchor})`;
  });
}
module.exports={sources,packageBody};

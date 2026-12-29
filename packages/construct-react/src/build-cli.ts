#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { BuildInputError, buildSite, serveSite } from './build';

const USAGE = `Usage: construct-build --stories <dir>... --out <dir> [--public <from>:<at>]...
       construct-build --stories <dir>... --serve <port> [--public <from>:<at>]...

Builds every *.stories.tsx below the given directories as a static site. The
preview is .construct/preview.tsx; .construct/vite.config.ts is optional.

  --stories <dir>       directory with stories and Canvas documents; repeatable
  --out <dir>           output directory, emptied first
  --serve <port>        serve the stories from their sources on 127.0.0.1 instead
  --public <from>:<at>  copy a file or directory into the site; repeatable
  --root <dir>          project directory (default: the current one)
`;
async function main() {
  const { values } = parseArgs({
    options: {
      stories: { type: 'string', multiple: true },
      out: { type: 'string' },
      serve: { type: 'string' },
      public: { type: 'string', multiple: true, default: [] },
      root: { type: 'string', default: '.' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return void console.log(USAGE);
  const { root, stories, out, serve } = values;
  if (!stories?.length || (out === undefined) === (serve === undefined))
    throw new BuildInputError('--stories and one of --out and --serve are required');
  const files = values.public.map((value) => {
    const [from, at, ...rest] = value.split(':');
    if (!from || !at || rest.length) throw new BuildInputError(`--public needs <from>:<at>: ${value}`);
    return { from, at };
  });
  if (serve !== undefined) {
    if (!/^\d{1,5}$/.test(serve)) throw new BuildInputError(`--serve needs a port: ${serve}`);
    const { url } = await serveSite({ root, stories, public: files, port: Number(serve) });
    return void console.log(`Stories on ${url}`);
  }
  if (!out) throw new BuildInputError('--out is empty');
  const site = await buildSite({ root, stories, out, public: files });
  console.log(`${site.stories.length} stories in ${out}, build ${site.buildId.slice(0, 12)}`);
}
main().catch((error: unknown) => {
  const usage = error instanceof BuildInputError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
  console.error(usage ? (error as Error).message : error);
  process.exitCode = usage ? 2 : 1;
});

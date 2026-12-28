# Official Website of CSESS

Official website of the Computer Science and Engineering Students' Society, HKUSTSU ([csess.su.hkust.edu.hk](https://csess.su.hkust.edu.hk)).

Built with React and Vite.

## Development

Requires Node.js and pnpm.

```bash
pnpm install
pnpm dev      # start the dev server
pnpm build    # production build
pnpm preview  # preview the production build
pnpm format   # run Prettier
```

## Images and publications

Images, publication covers, PDFs, and legacy flipbook HTML are served from Cloudflare R2 through the Worker at `https://assets.csess.workers.dev`. Large files stream directly from R2. Publication PDFs use ShortPixel glossy optimization where supported, and publication covers/flipbook images use quality-90 image transforms. The legacy SFTP server now keeps only small files; see [AGENTS.md](AGENTS.md) for the storage layout, Worker pipeline, and deployment details.

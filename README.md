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

## Images

Images (including legacy publication flipbooks) are served and optimized through a Cloudflare Worker at `https://assets.csess.workers.dev`. See [AGENTS.md](AGENTS.md) for the image pipeline, parameters, Worker bindings, and deployment details.

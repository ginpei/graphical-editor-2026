# sv

Everything you need to build a Svelte project, powered by [`sv`](https://github.com/sveltejs/cli).

## Creating a project

If you're seeing this, you've probably already done this step. Congrats!

```sh
# create a new project
npx sv create my-app
```

To recreate this project with the same configuration:

```sh
# recreate this project
npx sv@1.7.1 create --template minimal --types ts --install npm .
```

## Adding features

Add features to your project with `sv add`:

```sh
npx sv add
```

For example, to add Tailwind CSS:

```sh
npx sv add tailwindcss
```

## Developing

Once you've created a project and installed dependencies with `npm install` (or `pnpm install` or `yarn`), start a development server:

```sh
npm run dev

# or start the server and open the app in a new browser tab
npm run dev -- --open
```

## Building

To create a production version of your app:

```sh
npm run build
```

You can preview the production build with `npm run preview`.

## Deploy

The app runs on AWS with SST (Lambda, S3 and CloudFront). GitHub Actions deploys it.

- Production: a push to `main` deploys the stage `production`. Run the "Remove" workflow by hand to delete it
- Preview: add the label `preview` to a PR to deploy the stage `pr-<number>`. A bot comment shows the state and the URL in about 5 to 10 minutes. The preview is removed when the label is removed, when the PR is closed, or 2 hours after deploy
- Claude: write `@claude` in an issue or a PR to make Claude work on it. Claude also reviews each PR

Cost: you pay per use, so each stage is almost $0 per month at low traffic. One preview is about $0. A database will add cost when it is added.

`adapter-sst.js` wraps `svelte-kit-sst` because it does not support SvelteKit 3 yet. The build fails if the adapter code changes. Then check the new version of `svelte-kit-sst`.

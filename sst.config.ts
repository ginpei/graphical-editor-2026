/// <reference path="./.sst/platform/config.d.ts" />
export default $config({
  app() {
    const config = {
      home: "aws",
      name: "graphical-editor-2026",
      // Delete everything on `sst remove`
      removal: "remove",
    } as const;
    return config;
  },
  async run() {
    const web = new sst.aws.SvelteKit("Web");

    const outputs = { url: web.url };
    return outputs;
  },
});

import sharp from "sharp";
const logo = (size) =>
  sharp("graph_ui/logo.svg", { density: 576 }).resize(size, size).png();
await logo(1024).toFile("build/mutuals.png");
// Mac icons leave a margin, so the full-size one looks too big in the Dock.
await logo(824)
  .extend({
    top: 100,
    bottom: 100,
    left: 100,
    right: 100,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  })
  .toFile("build/mutuals-dock.png");

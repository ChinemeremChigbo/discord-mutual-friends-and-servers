import sharp from "sharp";
await sharp("graph_ui/logo.svg", { density: 576 })
  .resize(1024, 1024)
  .png()
  .toFile("build/mutuals.png");

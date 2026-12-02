const HtmlWebpackPlugin = require("html-webpack-plugin");
const path = require("path");

const development = process.env.NODE_ENV === "development";
module.exports = {
  devtool: development ? "source-map" : false,
  entry: {
    stub: "./addon/experiment-api/stub.mjs",
    // Rekindle: dev-frame (browser preview) entry removed, the folder is not vendored
  },
  mode: "none",
  // Rekindle: no "global" shim. Its runtime helper finds the global object with
  // new Function("return this"), which add-on linters flag as eval; the reader never needs it.
  node: { global: false },
  optimization: {
    minimize: false,
    splitChunks: {
      name: false,
      chunks: "all",
      minChunks: 1,
    },
  },
  output: {
    path: path.resolve(__dirname, "dist", "content"),
    filename: "[name].bundle.js",
    // Rekindle: a fixed path instead of "auto", which needs the global-object helper above.
    // Relative to the pages that load the bundles (experiment-api/stub.html, content/standalone.html).
    publicPath: "../content/",
  },
  plugins: [
    new HtmlWebpackPlugin({
      hash: false,
      template: "./addon/experiment-api/stub.html",
      chunks: ["stub"],
      filename: "../experiment-api/stub.html",
    }),
    new HtmlWebpackPlugin({
      hash: false,
      template: "./addon/content/standalone.html",
      chunks: ["stub"],
      filename: "standalone.html",
    }),
  ],
  resolve: {
    extensions: [".js", ".mjs"],
  },
};

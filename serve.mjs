
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2] ?? 8080);
const mime = { ".html": "text/html", ".css": "text/css", ".mjs": "text/javascript", ".json": "application/json", ".md": "text/plain" };
const hostedDemoRoot = "https://tqthinh704.github.io/handshake-agentic-web/";
const bundledLinks = new Set(["/links.json", "/demo-sites/unit-converter/links.json",
  "/demo-sites/recipe-scaler/links.json", "/demo-sites/trail-planner/links.json"]);

createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    let file = resolve(root, "." + pathname);
    const local = relative(root, file);
    if (isAbsolute(local) || local === ".." || local.startsWith(".." + sep) || !["GET", "HEAD"].includes(req.method)) throw new Error();
    if ((await stat(file)).isDirectory()) {
      if (!pathname.endsWith("/")) { res.writeHead(301, { Location: pathname + "/" }).end(); return; }
      file = join(file, "index.html");
    }
    const info = await stat(file);
    if (!info.isFile()) throw new Error();
    // The co-bundled peers keep their absolute publishing URLs in the static files.
    const localLinks = bundledLinks.has(pathname)
      ? Buffer.from((await readFile(file, "utf8")).replaceAll(hostedDemoRoot, "/"))
      : null;
    res.writeHead(200, {
      "Access-Control-Allow-Origin": "*", "Content-Type": (mime[extname(file)] || "text/plain") + "; charset=utf-8",
      "Content-Length": localLinks?.length ?? info.size, "X-Content-Type-Options": "nosniff"
    });
    if (req.method === "HEAD") res.end();
    else if (localLinks) res.end(localLinks);
    else createReadStream(file).on("error", () => res.destroy()).pipe(res);
  } catch { res.writeHead(404, { "Access-Control-Allow-Origin": "*", "Content-Type": "text/plain" }).end("File not found"); }
}).listen(port, "127.0.0.1", () => console.log("Handshake at http://127.0.0.1:" + port + "/"));

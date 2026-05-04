import { serve } from "@hono/node-server";
import app from "./index.js";

const port = parseInt(process.env.PORT ?? "3003");
serve({ fetch: app.fetch, port }, () => {
  console.log(`Poem snap running at http://localhost:${port}`);
});

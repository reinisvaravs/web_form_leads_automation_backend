import "dotenv/config";

import app from "./app.js";

const DEFAULT_PORT = 4000;
const configuredPort = Number.parseInt(process.env.PORT ?? "", 10);
const port = Number.isInteger(configuredPort) && configuredPort > 0
  ? configuredPort
  : DEFAULT_PORT;

app.listen(port, () => {
  console.log(`Lead Inbox API listening on http://localhost:${port}`);
});

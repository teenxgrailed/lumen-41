// Stands in for Creem on the throwaway CI server: answers only the product lookup
// (#895 reads trial_period_days from it). Nothing else is served.
import http from "node:http";

http
  .createServer((req, res) => {
    const m = /^\/v1\/products\/([^/?]+)/.exec(req.url ?? "");
    res.setHeader("content-type", "application/json");
    if (!m) {
      res.statusCode = 404;
      return res.end("{}");
    }
    res.end(JSON.stringify({ id: decodeURIComponent(m[1]), trial_period_days: 14 }));
  })
  .listen(4999, "127.0.0.1");

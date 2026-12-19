import { createServer } from "node:http";

const orders = [
  { day: "Monday", orders: 42 },
  { day: "Tuesday", orders: 63 },
  { day: "Wednesday", orders: 58 }
];

createServer((request, response) => {
  if (request.method !== "GET" || request.url !== "/orders") {
    response.writeHead(404).end();
    return;
  }
  console.log("Received a source request");
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(orders));
}).listen(8790, "127.0.0.1", () => console.log("Demo source on http://127.0.0.1:8790/orders"));

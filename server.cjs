const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = __dirname;
const port = Number(process.env.PORT || 8765);
const host = process.env.HOST || "0.0.0.0";

function send(res, status, body, contentType = "text/plain; charset=utf-8") {
  res.writeHead(status, { "Content-Type": contentType });
  res.end(body);
}

function requestText(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36",
        "Referer": "https://fund.eastmoney.com/",
        "Accept": "application/javascript,text/javascript,*/*"
      }
    }, response => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", chunk => {
        text += chunk;
      });
      response.on("end", () => {
        if (response.statusCode >= 400) {
          reject(new Error(`净值接口返回 ${response.statusCode}`));
          return;
        }
        resolve(text);
      });
    });

    req.setTimeout(15000, () => {
      req.destroy(new Error("净值接口响应超时"));
    });
    req.on("error", reject);
  });
}

async function loadFund(code) {
  const text = await requestText(`https://fund.eastmoney.com/pingzhongdata/${code}.js?v=${Date.now()}`);
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(text, sandbox, { timeout: 3000 });

  const trend = sandbox.Data_netWorthTrend || [];
  if (!Array.isArray(trend) || !trend.length) {
    throw new Error("没有获取到净值数据，请检查基金代码");
  }

  return {
    code,
    name: sandbox.fS_name || code,
    rows: trend
      .map(item => ({
        date: new Date(item.x).toISOString().slice(0, 10),
        nav: Number(item.y),
        dailyRate: Number(item.equityReturn || 0) / 100
      }))
      .filter(item => item.date && Number.isFinite(item.nav))
  };
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host || `${host}:${port}`}`);

  if (requestUrl.pathname === "/api/fund") {
    const code = requestUrl.searchParams.get("code") || "";
    if (!/^\d{6}$/.test(code)) {
      send(res, 400, JSON.stringify({ error: "请输入 6 位基金代码" }), "application/json; charset=utf-8");
      return;
    }

    try {
      send(res, 200, JSON.stringify(await loadFund(code)), "application/json; charset=utf-8");
    } catch (error) {
      send(res, 502, JSON.stringify({ error: error.message || "净值数据获取失败" }), "application/json; charset=utf-8");
    }
    return;
  }

  const name = requestUrl.pathname === "/" ? "/fund-profit-chart.html" : requestUrl.pathname;
  const file = path.join(root, decodeURIComponent(name));
  if (!file.startsWith(root)) {
    send(res, 403, "Forbidden");
    return;
  }

  fs.readFile(file, (error, data) => {
    if (error) {
      send(res, 404, "Not found");
      return;
    }

    const ext = path.extname(file).toLowerCase();
    const types = {
      ".html": "text/html; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8"
    };
    send(res, 200, data, types[ext] || "application/octet-stream");
  });
});

server.listen(port, host, () => {
  const displayHost = host === "0.0.0.0" ? "localhost" : host;
  console.log(`基金收益图表已启动：http://${displayHost}:${port}/`);
});

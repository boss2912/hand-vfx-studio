import { defineConfig } from 'vite';

function trackerRouteRedirect() {
  const handle = (req, res, next) => {
    if (req.url === '/tracker' || req.url === '/tracker/') {
      res.statusCode = 302;
      res.setHeader('Location', '/demos/hand-tracker/index.html');
      res.end();
      return;
    }
    next();
  };
  return {
    name: 'tracker-route-redirect',
    configureServer(server) {
      server.middlewares.use(handle);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handle);
    },
  };
}

export default defineConfig({
  plugins: [trackerRouteRedirect()],
});

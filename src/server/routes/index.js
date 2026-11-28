'use strict';

const { registerConfigRoutes } = require('./config.routes');
const { registerEditorRoutes } = require('./editor.routes');
const { registerPlayerStateRoutes } = require('./playerState.routes');
const { registerEberclipRoutes } = require('./eberclip.routes');

// Wire every HTTP route group onto the Express app.
function registerRoutes(app) {
  registerEditorRoutes(app);
  registerPlayerStateRoutes(app);
  registerConfigRoutes(app);
  registerEberclipRoutes(app);
}

module.exports = { registerRoutes };

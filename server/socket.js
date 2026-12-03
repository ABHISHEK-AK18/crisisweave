const { Server } = require('socket.io');

let ioInstance = null;

function initSocket(httpServer, handlers = {}) {
  ioInstance = new Server(httpServer, {
    cors: { origin: '*' }
  });

  ioInstance.on('connection', (socket) => {
    socket.emit('socket:connected', {
      connectedAt: new Date().toISOString(),
      socketId: socket.id
    });

    socket.on('team:gps_update', async (payload = {}, ack) => {
      try {
        if (typeof handlers.onTeamGpsUpdate === 'function') {
          const team = await handlers.onTeamGpsUpdate(payload);
          if (typeof ack === 'function') ack({ ok: true, team });
        }
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });
  });

  return ioInstance;
}

function getIO() {
  return ioInstance;
}

function emitEvent(eventName, payload) {
  if (ioInstance) {
    ioInstance.emit(eventName, payload);
  }
}

module.exports = {
  initSocket,
  getIO,
  emitEvent
};

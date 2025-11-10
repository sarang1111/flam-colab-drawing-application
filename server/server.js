/**
 * Express + WebSocket Server
 * Main server entry point with real-time drawing synchronization
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const RoomManager = require('./rooms.js');
const DrawingStateManager = require('./drawing-state.js');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Serve static files from the client directory
app.use(express.static(path.join(__dirname, '../client')));

// Initialize managers
const roomManager = new RoomManager();
const drawingState = new DrawingStateManager();

// Handle connections
io.on('connection', (socket) => {
  const roomId = 'main'; // For now, single room. Can be extended for multiple rooms
  
  console.log(`Client connected: ${socket.id}`);
  
  try {
    // Add user to room - handle potential errors
    let user;
    try {
      user = roomManager.addUser(roomId, socket.id);
      if (!user) {
        throw new Error('Failed to add user to room');
      }
    } catch (error) {
      console.error(`Error adding user ${socket.id} to room:`, error);
      socket.emit('error', { message: 'Failed to join room' });
      socket.disconnect();
      return;
    }
  
  // Send user info and online users
  socket.emit('user-connected', {
    userId: user.id,
    userName: user.name,
    color: user.color,
    onlineUsers: roomManager.getOnlineUsers(roomId)
  });
  
  // Broadcast new user to others
  socket.broadcast.emit('user-joined', {
    id: user.id,
    name: user.name,
    color: user.color,
    socketId: socket.id
  });
  
  // Handle ping for latency tracking
  socket.on('ping', () => {
    socket.emit('pong');
  });
  
  // Handle drawing events with error handling
  socket.on('draw-start', (data) => {
    try {
      // Validate data structure
      if (!data || typeof data.x !== 'number' || typeof data.y !== 'number') {
        console.warn(`Invalid draw-start data from ${socket.id}:`, data);
        return;
      }
      
      socket.broadcast.emit('draw-start', {
        x: data.x,
        y: data.y,
        tool: data.tool || 'brush',
        color: data.color || user.color,
        width: data.width || 5,
        userId: user.id
      });
    } catch (error) {
      console.error(`Error handling draw-start from ${socket.id}:`, error);
    }
  });
  
  // Handle batched draw-move events
  socket.on('draw-move-batch', (batchData) => {
    try {
      // Validate batch data structure
      if (!batchData || !Array.isArray(batchData.events) || batchData.events.length === 0) {
        console.warn(`Invalid draw-move-batch data from ${socket.id}:`, batchData);
        return;
      }
      
      // Limit batch size to prevent abuse
      const maxBatchSize = 50;
      const events = batchData.events.slice(0, maxBatchSize);
      
      socket.broadcast.emit('draw-move-batch', {
        events: events,
        count: events.length,
        userId: user.id,
        color: user.color
      });
    } catch (error) {
      console.error(`Error handling draw-move-batch from ${socket.id}:`, error);
    }
  });
  
  // Also handle individual draw-move for compatibility
  socket.on('draw-move', (data) => {
    socket.broadcast.emit('draw-move', {
      ...data,
      userId: user.id,
      color: user.color
    });
  });
  
  socket.on('draw-end', (data) => {
    // Store operation in drawing state
    if (data.pathId) {
      drawingState.addOperation(roomId, {
        type: 'draw',
        userId: user.id,
        pathId: data.pathId,
        layerId: data.layerId,
        timestamp: data.timestamp || Date.now()
      });
    }
    
    socket.broadcast.emit('draw-end', {
      ...data,
      userId: user.id,
      color: user.color
    });
  });
  
  // Handle cursor movement
  socket.on('cursor-move', (data) => {
    socket.broadcast.emit('cursor-move', {
      ...data,
      userId: user.id,
      color: user.color
    });
  });
  
  // Handle undo/redo with conflict resolution
  socket.on('undo', (data) => {
    try {
      const undoResult = drawingState.performUndo(roomId, user.id);
      
      if (undoResult) {
        // Broadcast to all clients
        io.emit('undo', {
          operation: undoResult.operation,
          type: undoResult.type,
          userId: undoResult.userId,
          pathId: undoResult.pathId,
          requestedBy: user.id,
          color: user.color
        });
      }
    } catch (error) {
      console.error(`Error handling undo from ${socket.id}:`, error);
      socket.emit('error', { message: 'Failed to perform undo operation' });
    }
  });
  
  socket.on('redo', (data) => {
    try {
      const redoResult = drawingState.performRedo(roomId, user.id);
      
      if (redoResult) {
        io.emit('redo', {
          operation: redoResult.operation,
          type: redoResult.type,
          userId: redoResult.userId,
          pathId: redoResult.pathId,
          requestedBy: user.id,
          color: user.color
        });
      }
    } catch (error) {
      console.error(`Error handling redo from ${socket.id}:`, error);
      socket.emit('error', { message: 'Failed to perform redo operation' });
    }
  });
  
  // Handle clear canvas
  socket.on('clear-canvas', () => {
    drawingState.clearCanvas(roomId);
    io.emit('clear-canvas', {
      userId: user.id,
      color: user.color
    });
  });
  
  // Handle disconnect
  socket.on('disconnect', (reason) => {
    try {
      const removedUser = roomManager.removeUser(roomId, socket.id);
      if (removedUser) {
        console.log(`User disconnected: ${removedUser.name} (${socket.id}), reason: ${reason}`);
        socket.broadcast.emit('user-left', {
          socketId: socket.id
        });
      }
    } catch (error) {
      console.error(`Error handling disconnect for ${socket.id}:`, error);
    }
  });
  
  // Handle socket errors
  socket.on('error', (error) => {
    console.error(`Socket error for ${socket.id}:`, error);
  });
  
  } catch (error) {
    console.error(`Error in connection handler for ${socket.id}:`, error);
    socket.emit('error', { message: 'Connection error occurred' });
    socket.disconnect();
  }
});

const PORT = process.env.PORT || 3000;

// Start server with error handling
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Room management initialized`);
  console.log(`Drawing state manager initialized`);
}).on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Try a different port:`);
    console.error(`  PORT=3001 npm start`);
    process.exit(1);
  } else {
    console.error('Server error:', error);
    process.exit(1);
  }
});

// Handle uncaught exceptions gracefully
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  // Don't exit - log and continue (server should stay up)
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  // Don't exit - log and continue
});

module.exports = { app, server, io };


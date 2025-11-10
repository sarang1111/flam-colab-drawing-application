const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Serve static files from the public directory
app.use(express.static(path.join(__dirname, '../public')));

// Store connected users
const users = new Map();
let userIdCounter = 0;

// Available colors for users
const availableColors = [
  '#FF6B6B', '#4ECDC4', '#45B7D1', '#FFA07A', 
  '#98D8C8', '#F7DC6F', '#BB8FCE', '#85C1E2'
];

// Get next available color
function getNextColor() {
  const usedColors = Array.from(users.values()).map(u => u.color);
  for (const color of availableColors) {
    if (!usedColors.includes(color)) {
      return color;
    }
  }
  // If all colors are used, cycle through them
  return availableColors[users.size % availableColors.length];
}

io.on('connection', (socket) => {
  const userId = `user_${++userIdCounter}`;
  const userColor = getNextColor();
  const userName = `User ${userIdCounter}`;
  
  users.set(socket.id, {
    id: userId,
    name: userName,
    color: userColor,
    socketId: socket.id
  });

  console.log(`User connected: ${userName} (${socket.id})`);

  // Send current user info and all online users
  socket.emit('user-connected', {
    userId,
    userName,
    color: userColor,
    onlineUsers: Array.from(users.values()).map(u => ({
      id: u.id,
      name: u.name,
      color: u.color,
      socketId: u.socketId
    }))
  });

  // Broadcast new user to others
  socket.broadcast.emit('user-joined', {
    id: userId,
    name: userName,
    color: userColor,
    socketId: socket.id
  });

  // Handle drawing events
  socket.on('draw-start', (data) => {
    socket.broadcast.emit('draw-start', {
      ...data,
      userId,
      color: userColor
    });
  });

  socket.on('draw-move', (data) => {
    socket.broadcast.emit('draw-move', {
      ...data,
      userId,
      color: userColor
    });
  });

  socket.on('draw-end', (data) => {
    socket.broadcast.emit('draw-end', {
      ...data,
      userId,
      color: userColor
    });
  });

  // Handle cursor movement
  socket.on('cursor-move', (data) => {
    socket.broadcast.emit('cursor-move', {
      ...data,
      userId,
      color: userColor
    });
  });

  // Handle undo/redo
  socket.on('undo', (data) => {
    io.emit('undo', {
      ...data,
      userId,
      color: userColor
    });
  });

  socket.on('redo', (data) => {
    io.emit('redo', {
      ...data,
      userId,
      color: userColor
    });
  });

  // Handle clear canvas
  socket.on('clear-canvas', () => {
    io.emit('clear-canvas', {
      userId,
      color: userColor
    });
  });

  // Handle disconnect
  socket.on('disconnect', () => {
    const user = users.get(socket.id);
    if (user) {
      console.log(`User disconnected: ${user.name} (${socket.id})`);
      users.delete(socket.id);
      socket.broadcast.emit('user-left', {
        socketId: socket.id
      });
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});


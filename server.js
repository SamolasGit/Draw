/**
 * Collaborative Whiteboard Server
 * Handles room creation, joining, and real-time drawing synchronization
 * No database - rooms exist only in memory while users are connected
 */

const express = require("express");
const http = require("http");
const socketIo = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

// Serve static files (HTML, CSS, JS)
app.use(express.static(__dirname));

// In-memory storage for rooms
// Structure: { roomCode: { users: Set, drawings: Map } }
const rooms = new Map();

/**
 * Generate a random 5-digit room code
 */
function generateRoomCode() {
  return Math.floor(10000 + Math.random() * 90000).toString();
}

/**
 * Create a new room with a unique code
 */
function createRoom() {
  let roomCode;
  // Ensure the code is unique
  do {
    roomCode = generateRoomCode();
  } while (rooms.has(roomCode));

  // Initialize room with empty users set and drawings map
  rooms.set(roomCode, {
    users: new Set(),
    drawings: new Map(), // { drawingId: drawingObject }
  });

  return roomCode;
}

/**
 * Add a user to a room
 */
function joinRoom(socketId, roomCode) {
  if (!rooms.has(roomCode)) {
    return false;
  }
  rooms.get(roomCode).users.add(socketId);
  return true;
}

/**
 * Remove a user from their room and cleanup empty rooms
 */
function leaveRoom(socketId) {
  for (const [roomCode, room] of rooms.entries()) {
    if (room.users.has(socketId)) {
      room.users.delete(socketId);

      // If room is now empty, delete it
      if (room.users.size === 0) {
        rooms.delete(roomCode);
        console.log(`Room ${roomCode} deleted (empty)`);
      }

      return roomCode;
    }
  }
  return null;
}

/**
 * Get the room code for a given socket
 */
function getRoomForSocket(socketId) {
  for (const [roomCode, room] of rooms.entries()) {
    if (room.users.has(socketId)) {
      return roomCode;
    }
  }
  return null;
}

// Socket.IO connection handling
io.on("connection", (socket) => {
  console.log(`User connected: ${socket.id}`);

  /**
   * Handle room creation request
   */
  socket.on("create-room", () => {
    const roomCode = createRoom();
    joinRoom(socket.id, roomCode);
    socket.join(roomCode);

    console.log(`Room created: ${roomCode} by ${socket.id}`);

    socket.emit("room-created", { roomCode });
  });

  /**
   * Handle room join request
   */
  socket.on("join-room", (data) => {
    const { roomCode } = data;

    if (joinRoom(socket.id, roomCode)) {
      socket.join(roomCode);

      console.log(`User ${socket.id} joined room ${roomCode}`);

      // Send existing drawings to the new user
      const room = rooms.get(roomCode);
      const existingDrawings = Array.from(room.drawings.values());

      socket.emit("room-joined", {
        roomCode,
        existingDrawings,
      });

      // Notify other users in the room
      socket.to(roomCode).emit("user-joined", {
        userId: socket.id,
      });
    } else {
      socket.emit("room-error", {
        message: "Room not found",
      });
    }
  });

  /**
   * Handle new drawing creation
   * Broadcast to all users in the same room
   */
  socket.on("drawing-created", (data) => {
    const roomCode = getRoomForSocket(socket.id);

    if (roomCode) {
      const room = rooms.get(roomCode);

      // Store the drawing in the room
      room.drawings.set(data.id, data);

      // Broadcast to all other users in the room
      socket.to(roomCode).emit("drawing-created", data);

      console.log(`Drawing created in room ${roomCode}: ${data.id}`);
    }
  });

  /**
   * Handle drawing updates (movement, modification)
   * Broadcast to all users in the same room
   */
  socket.on("drawing-updated", (data) => {
    const roomCode = getRoomForSocket(socket.id);

    if (roomCode) {
      const room = rooms.get(roomCode);

      // Update the drawing in storage
      if (room.drawings.has(data.id)) {
        const existingDrawing = room.drawings.get(data.id);
        room.drawings.set(data.id, { ...existingDrawing, ...data });
      }

      // Broadcast to all other users in the room
      socket.to(roomCode).emit("drawing-updated", data);
    }
  });

  /**
   * Handle drawing deletion
   * Broadcast to all users in the same room
   */
  socket.on("drawing-deleted", (data) => {
    const roomCode = getRoomForSocket(socket.id);

    if (roomCode) {
      const room = rooms.get(roomCode);

      // Remove the drawing from storage
      room.drawings.delete(data.id);

      // Broadcast to all other users in the room
      socket.to(roomCode).emit("drawing-deleted", data);

      console.log(`Drawing deleted in room ${roomCode}: ${data.id}`);
    }
  });

  /**
   * Handle user disconnect
   * Clean up rooms and notify other users
   */
  socket.on("disconnect", () => {
    const roomCode = leaveRoom(socket.id);

    if (roomCode) {
      console.log(`User ${socket.id} left room ${roomCode}`);

      // Notify other users in the room
      socket.to(roomCode).emit("user-left", {
        userId: socket.id,
      });
    }

    console.log(`User disconnected: ${socket.id}`);
  });
});

// Start the server
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

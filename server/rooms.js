/**
 * Room Management Module
 * Handles user sessions, room state, and user management
 */

class RoomManager {
    constructor() {
        this.rooms = new Map(); // roomId -> Room
        this.defaultRoomId = 'main';
        this.initializeDefaultRoom();
    }
    
    initializeDefaultRoom() {
        this.rooms.set(this.defaultRoomId, {
            id: this.defaultRoomId,
            users: new Map(),
            userIdCounter: 0,
            availableColors: [
                '#FF6B6B', '#4ECDC4', '#45B7D1', '#FFA07A',
                '#98D8C8', '#F7DC6F', '#BB8FCE', '#85C1E2'
            ]
        });
    }
    
    getRoom(roomId = this.defaultRoomId) {
        return this.rooms.get(roomId) || this.rooms.get(this.defaultRoomId);
    }
    
    addUser(roomId, socketId) {
        // Validate inputs
        if (!roomId || typeof roomId !== 'string') {
            throw new Error('RoomManager.addUser: roomId must be a non-empty string');
        }
        if (!socketId || typeof socketId !== 'string') {
            throw new Error('RoomManager.addUser: socketId must be a non-empty string');
        }
        
        const room = this.getRoom(roomId);
        if (!room) {
            throw new Error(`RoomManager.addUser: Room ${roomId} not found`);
        }
        
        // Check if user already exists (shouldn't happen, but handle gracefully)
        if (room.users.has(socketId)) {
            console.warn(`RoomManager: User with socketId ${socketId} already exists`);
            return room.users.get(socketId);
        }
        
        const userId = `user_${++room.userIdCounter}`;
        const userName = `User ${room.userIdCounter}`;
        const color = this.getNextAvailableColor(room);
        
        const user = {
            id: userId,
            name: userName,
            color: color,
            socketId: socketId,
            joinedAt: Date.now()
        };
        
        room.users.set(socketId, user);
        return user;
    }
    
    removeUser(roomId, socketId) {
        const room = this.getRoom(roomId);
        const user = room.users.get(socketId);
        if (user) {
            room.users.delete(socketId);
            return user;
        }
        return null;
    }
    
    getUser(roomId, socketId) {
        const room = this.getRoom(roomId);
        return room.users.get(socketId);
    }
    
    getOnlineUsers(roomId) {
        const room = this.getRoom(roomId);
        return Array.from(room.users.values()).map(u => ({
            id: u.id,
            name: u.name,
            color: u.color,
            socketId: u.socketId
        }));
    }
    
    getNextAvailableColor(room) {
        const usedColors = Array.from(room.users.values()).map(u => u.color);
        for (const color of room.availableColors) {
            if (!usedColors.includes(color)) {
                return color;
            }
        }
        // If all colors are used, cycle through them
        return room.availableColors[room.users.size % room.availableColors.length];
    }
    
    getUserCount(roomId) {
        const room = this.getRoom(roomId);
        return room.users.size;
    }
}

module.exports = RoomManager;


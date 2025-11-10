/**
 * Main Application Module
 * Initializes and coordinates all components
 */

import { CanvasManager } from './canvas.js';
import { WebSocketManager } from './websocket.js';

class CollaborativeDrawingApp {
    constructor() {
        this.canvasManager = null;
        this.wsManager = null;
        this.onlineUsers = new Map();
        this.currentUserId = null;
        
        this.init();
    }
    
    init() {
        try {
            // Check if Socket.io is available
            if (typeof io === 'undefined') {
                throw new Error('Socket.io library not loaded. Check that /socket.io/socket.io.js is accessible.');
            }
            
            // Initialize Socket.io
            const socket = io();
            if (!socket) {
                throw new Error('Failed to create Socket.io connection');
            }
            
            this.wsManager = new WebSocketManager(socket);
            
            // Initialize Canvas - validate elements exist
            const canvas = document.getElementById('drawing-canvas');
            if (!canvas) {
                throw new Error('Canvas element not found. Check HTML structure.');
            }
            
            const cursorsOverlay = document.getElementById('cursors-overlay');
            if (!cursorsOverlay) {
                throw new Error('Cursors overlay element not found. Check HTML structure.');
            }
            
            this.canvasManager = new CanvasManager(canvas, cursorsOverlay);
            
            // Setup UI event handlers
            this.setupUIHandlers();
            
            // Setup WebSocket event handlers
            this.setupWebSocketHandlers();
        } catch (error) {
            console.error('CollaborativeDrawingApp: Initialization failed', error);
            // Show user-friendly error message
            this.showError('Failed to initialize application: ' + error.message);
            throw error; // Re-throw to prevent app from running in broken state
        }
    }
    
    showError(message) {
        // Create error banner if it doesn't exist
        let errorBanner = document.getElementById('error-banner');
        if (!errorBanner) {
            errorBanner = document.createElement('div');
            errorBanner.id = 'error-banner';
            errorBanner.style.cssText = `
                position: fixed;
                top: 20px;
                left: 50%;
                transform: translateX(-50%);
                background: #ff4444;
                color: white;
                padding: 15px 20px;
                border-radius: 5px;
                box-shadow: 0 2px 10px rgba(0,0,0,0.2);
                z-index: 10000;
                max-width: 500px;
            `;
            document.body.appendChild(errorBanner);
        }
        errorBanner.textContent = message;
        errorBanner.style.display = 'block';
        
        // Auto-hide after 10 seconds
        setTimeout(() => {
            if (errorBanner) {
                errorBanner.style.display = 'none';
            }
        }, 10000);
    }
    
    setupUIHandlers() {
        // Tool selection
        document.getElementById('brush-tool').addEventListener('click', () => {
            this.canvasManager.setTool('brush');
            document.getElementById('brush-tool').classList.add('active');
            document.getElementById('eraser-tool').classList.remove('active');
        });
        
        document.getElementById('eraser-tool').addEventListener('click', () => {
            this.canvasManager.setTool('eraser');
            document.getElementById('eraser-tool').classList.add('active');
            document.getElementById('brush-tool').classList.remove('active');
        });
        
        // Color picker
        const colorPicker = document.getElementById('color-picker');
        colorPicker.addEventListener('input', (e) => {
            this.canvasManager.setColor(e.target.value);
        });
        
        // Color presets
        document.querySelectorAll('.color-preset').forEach(preset => {
            preset.addEventListener('click', () => {
                const color = preset.dataset.color;
                this.canvasManager.setColor(color);
                colorPicker.value = color;
            });
        });
        
        // Stroke width
        const strokeWidthSlider = document.getElementById('stroke-width');
        const strokeWidthValue = document.getElementById('stroke-width-value');
        strokeWidthSlider.addEventListener('input', (e) => {
            const width = parseInt(e.target.value);
            this.canvasManager.setStrokeWidth(width);
            strokeWidthValue.textContent = `${width}px`;
        });
        
        // Action buttons
        document.getElementById('undo-btn').addEventListener('click', () => {
            if (this.canvasManager.canUndo()) {
                this.canvasManager.performUndo();
                this.wsManager.emitUndo();
                this.updateUndoRedoButtons();
            }
        });
        
        document.getElementById('redo-btn').addEventListener('click', () => {
            if (this.canvasManager.canRedo()) {
                this.canvasManager.performRedo();
                this.wsManager.emitRedo();
                this.updateUndoRedoButtons();
            }
        });
        
        document.getElementById('clear-btn').addEventListener('click', () => {
            if (confirm('Clear the entire canvas? This will affect all users.')) {
                this.canvasManager.clearCanvas();
                this.wsManager.emitClearCanvas();
                this.updateUndoRedoButtons();
            }
        });
    }
    
    setupWebSocketHandlers() {
        // User connection
        this.wsManager.onUserConnected((data) => {
            this.currentUserId = data.userId;
            this.canvasManager.setCurrentUserId(data.userId);
            document.getElementById('current-user').textContent = `${data.userName} (You)`;
            
            data.onlineUsers.forEach(user => {
                this.addUser(user);
            });
        });
        
        this.wsManager.onUserJoined((user) => {
            this.addUser(user);
        });
        
        this.wsManager.onUserLeft((data) => {
            this.removeUser(data.socketId);
            this.removeCursor(data.socketId);
        });
        
        // Drawing events
        this.canvasManager.onDrawStart = (data) => {
            this.wsManager.emitDrawStart(data);
        };
        
        this.canvasManager.onDrawMove = (data) => {
            this.wsManager.emitDrawMove(data);
        };
        
        this.canvasManager.onDrawEnd = (data) => {
            this.wsManager.emitDrawEnd(data);
        };
        
        this.canvasManager.onCursorMove = (coords) => {
            this.wsManager.emitCursorMove(coords);
        };
        
        this.canvasManager.onHistoryChange = () => {
            this.updateUndoRedoButtons();
        };
        
        // Remote drawing events
        this.wsManager.onDrawStart((data) => {
            this.canvasManager.handleRemoteDrawStart(data);
        });
        
        this.wsManager.onDrawMove((data) => {
            this.canvasManager.handleRemoteDrawMove(data);
        });
        
        this.wsManager.onDrawEnd((data) => {
            this.canvasManager.handleRemoteDrawEnd(data);
        });
        
        this.wsManager.onCursorMove((data) => {
            this.updateCursor(data.userId, data.x, data.y, data.color);
        });
        
        this.wsManager.onUndo((data) => {
            this.canvasManager.handleRemoteUndo(data);
            this.updateUndoRedoButtons();
        });
        
        this.wsManager.onRedo((data) => {
            this.canvasManager.handleRemoteRedo(data);
            this.updateUndoRedoButtons();
        });
        
        this.wsManager.onClearCanvas((data) => {
            this.canvasManager.clearCanvas();
            this.updateUndoRedoButtons();
        });
    }
    
    addUser(user) {
        this.onlineUsers.set(user.id, user);
        this.updateUsersList();
    }
    
    removeUser(socketId) {
        for (const [id, user] of this.onlineUsers.entries()) {
            if (user.socketId === socketId) {
                this.onlineUsers.delete(id);
                break;
            }
        }
        this.updateUsersList();
    }
    
    updateUsersList() {
        const usersList = document.getElementById('users-list');
        usersList.innerHTML = '';
        
        this.onlineUsers.forEach((user, id) => {
            const userItem = document.createElement('div');
            userItem.className = 'user-item';
            if (id === this.currentUserId) {
                userItem.classList.add('current-user');
            }
            
            userItem.innerHTML = `
                <div class="user-color-indicator" style="background-color: ${user.color};"></div>
                <span class="user-name">${user.name}${id === this.currentUserId ? ' (You)' : ''}</span>
            `;
            
            usersList.appendChild(userItem);
        });
    }
    
    updateCursor(userId, x, y, color) {
        const canvas = document.getElementById('drawing-canvas');
        const cursorsOverlay = document.getElementById('cursors-overlay');
        const rect = canvas.getBoundingClientRect();
        const scaleX = rect.width / canvas.width;
        const scaleY = rect.height / canvas.height;
        
        const screenX = rect.left + x * scaleX;
        const screenY = rect.top + y * scaleY;
        
        let cursorEl = document.getElementById(`cursor-${userId}`);
        if (!cursorEl) {
            cursorEl = document.createElement('div');
            cursorEl.id = `cursor-${userId}`;
            cursorEl.className = 'cursor-indicator';
            cursorsOverlay.appendChild(cursorEl);
            
            const label = document.createElement('div');
            label.className = 'cursor-label';
            const user = this.onlineUsers.get(userId);
            label.textContent = user ? user.name : userId;
            cursorEl.appendChild(label);
        }
        
        cursorEl.style.left = `${screenX}px`;
        cursorEl.style.top = `${screenY}px`;
        cursorEl.style.borderColor = color;
        cursorEl.style.background = color;
        cursorEl.style.opacity = '0.7';
        
        clearTimeout(cursorEl.hideTimeout);
        cursorEl.hideTimeout = setTimeout(() => {
            cursorEl.style.opacity = '0';
        }, 2000);
    }
    
    removeCursor(userId) {
        const cursorEl = document.getElementById(`cursor-${userId}`);
        if (cursorEl) {
            cursorEl.remove();
        }
    }
    
    updateUndoRedoButtons() {
        document.getElementById('undo-btn').disabled = !this.canvasManager.canUndo();
        document.getElementById('redo-btn').disabled = !this.canvasManager.canRedo();
    }
}

// Initialize app when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        new CollaborativeDrawingApp();
    });
} else {
    new CollaborativeDrawingApp();
}


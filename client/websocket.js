/**
 * WebSocket Client Module
 * Handles real-time communication with batching, prediction, and latency handling
 */

export class WebSocketManager {
    constructor(socket) {
        this.socket = socket;
        this.currentUserId = null;
        this.currentUserColor = null;
        
        // Event batching for draw-move events
        this.drawMoveBatch = [];
        this.batchInterval = 16; // ~60fps
        this.batchTimer = null;
        
        // Client-side prediction queue
        this.predictionQueue = [];
        this.pendingOperations = new Map();
        this.operationIdCounter = 0;
        
        // Latency tracking
        this.latency = 0;
        this.lastPingTime = 0;
        
        this.setupEventHandlers();
        this.startBatching();
        this.startLatencyTracking();
    }
    
    setupEventHandlers() {
        // Validate socket exists
        if (!this.socket) {
            throw new Error('WebSocketManager: socket is required');
        }
        
        this.socket.on('connect', () => {
            console.log('Connected to server');
            // Reset state on reconnect
            this.drawMoveBatch = [];
        });
        
        this.socket.on('disconnect', (reason) => {
            console.warn('Disconnected from server:', reason);
            // Clear pending batches on disconnect
            this.drawMoveBatch = [];
        });
        
        this.socket.on('connect_error', (error) => {
            console.error('WebSocket connection error:', error);
            // Could show user-friendly message here
        });
        
        this.socket.on('pong', () => {
            if (this.lastPingTime > 0) {
                this.latency = Date.now() - this.lastPingTime;
            }
        });
    }
    
    startBatching() {
        // Batch draw-move events to reduce network overhead
        this.batchTimer = setInterval(() => {
            if (this.drawMoveBatch.length > 0) {
                this.flushDrawMoveBatch();
            }
        }, this.batchInterval);
    }
    
    flushDrawMoveBatch() {
        if (this.drawMoveBatch.length === 0) return;
        
        // Check socket is connected before sending
        if (!this.socket || !this.socket.connected) {
            console.warn('WebSocketManager: Cannot flush batch - socket not connected');
            // Keep batch for retry when reconnected
            return;
        }
        
        try {
            // Send batched events
            const batch = [...this.drawMoveBatch];
            this.drawMoveBatch = [];
            
            // Serialize drawing data efficiently
            const serialized = this.serializeDrawBatch(batch);
            
            if (serialized.length === 0) {
                console.warn('WebSocketManager: Serialized batch is empty');
                return;
            }
            
            this.socket.emit('draw-move-batch', {
                events: serialized,
                count: serialized.length
            });
        } catch (error) {
            console.error('WebSocketManager: Error flushing draw batch', error);
            // Restore batch for retry
            this.drawMoveBatch = batch;
        }
    }
    
    serializeDrawBatch(batch) {
        // Validate batch is an array
        if (!Array.isArray(batch)) {
            console.error('WebSocketManager: Batch is not an array');
            return [];
        }
        
        // Optimize serialization: only send changed values
        return batch
            .filter(event => {
                // Validate event structure before serializing
                if (!event || typeof event.x !== 'number' || typeof event.y !== 'number') {
                    console.warn('WebSocketManager: Invalid event in batch, skipping', event);
                    return false;
                }
                return true;
            })
            .map(event => ({
                x: Math.round(event.x * 10) / 10, // Round to 1 decimal
                y: Math.round(event.y * 10) / 10,
                t: event.tool === 'eraser' ? 'e' : 'b', // Shorten tool name
                c: event.color || '#000000', // Default color if missing
                w: Math.max(1, Math.min(event.width || 5, 50)) // Clamp width between 1-50
            }));
    }
    
    startLatencyTracking() {
        setInterval(() => {
            this.lastPingTime = Date.now();
            this.socket.emit('ping');
        }, 5000);
    }
    
    // Drawing events with client-side prediction
    emitDrawStart(data) {
        // Validate data structure
        if (!data || typeof data.x !== 'number' || typeof data.y !== 'number') {
            console.error('WebSocketManager: Invalid data for draw-start', data);
            return null;
        }
        
        // Check socket is connected
        if (!this.socket || !this.socket.connected) {
            console.warn('WebSocketManager: Cannot emit draw-start - socket not connected');
            return null;
        }
        
        try {
            const operationId = `op_${Date.now()}_${this.operationIdCounter++}`;
            
            // Store for prediction
            this.pendingOperations.set(operationId, {
                type: 'draw-start',
                data,
                timestamp: Date.now()
            });
            
            // Emit immediately (no batching for start/end)
            this.socket.emit('draw-start', {
                x: data.x,
                y: data.y,
                tool: data.tool || 'brush',
                color: data.color || '#000000',
                width: data.width || 5,
                operationId
            });
            
            return operationId;
        } catch (error) {
            console.error('WebSocketManager: Error emitting draw-start', error);
            return null;
        }
    }
    
    emitDrawMove(data) {
        // Add to batch instead of sending immediately
        this.drawMoveBatch.push({
            ...data,
            timestamp: Date.now()
        });
        
        // If batch is getting too large, flush early
        if (this.drawMoveBatch.length > 10) {
            this.flushDrawMoveBatch();
        }
    }
    
    emitDrawEnd(data) {
        // Flush any pending draw-move events
        this.flushDrawMoveBatch();
        
        this.socket.emit('draw-end', {
            ...data,
            timestamp: Date.now()
        });
    }
    
    emitCursorMove(coords) {
        // Throttle cursor updates to reduce network load
        if (!this.lastCursorEmit || Date.now() - this.lastCursorEmit > 50) {
            this.socket.emit('cursor-move', {
                x: coords.x,
                y: coords.y,
                timestamp: Date.now()
            });
            this.lastCursorEmit = Date.now();
        }
    }
    
    emitUndo() {
        this.socket.emit('undo', {
            timestamp: Date.now()
        });
    }
    
    emitRedo() {
        this.socket.emit('redo', {
            timestamp: Date.now()
        });
    }
    
    emitClearCanvas() {
        this.socket.emit('clear-canvas', {
            timestamp: Date.now()
        });
    }
    
    // Event listeners setup
    onUserConnected(callback) {
        this.socket.on('user-connected', (data) => {
            this.currentUserId = data.userId;
            this.currentUserColor = data.color;
            callback(data);
        });
    }
    
    onUserJoined(callback) {
        this.socket.on('user-joined', callback);
    }
    
    onUserLeft(callback) {
        this.socket.on('user-left', callback);
    }
    
    onDrawStart(callback) {
        this.socket.on('draw-start', (data) => {
            if (data.userId !== this.currentUserId) {
                callback(data);
            }
        });
    }
    
    onDrawMove(callback) {
        // Handle both individual and batched events
        this.socket.on('draw-move', (data) => {
            if (data.userId !== this.currentUserId) {
                callback(data);
            }
        });
        
        this.socket.on('draw-move-batch', (batchData) => {
            if (batchData.userId !== this.currentUserId && batchData.events) {
                // Deserialize and process batch
                const events = this.deserializeDrawBatch(batchData.events, batchData);
                events.forEach(event => {
                    callback({
                        ...event,
                        userId: batchData.userId,
                        color: batchData.color
                    });
                });
            }
        });
    }
    
    deserializeDrawBatch(events, metadata) {
        return events.map(event => ({
            x: event.x,
            y: event.y,
            tool: event.t === 'e' ? 'eraser' : 'brush',
            color: metadata.color, // Color comes from metadata
            width: event.w
        }));
    }
    
    onDrawEnd(callback) {
        this.socket.on('draw-end', (data) => {
            if (data.userId !== this.currentUserId) {
                callback(data);
            }
        });
    }
    
    onCursorMove(callback) {
        this.socket.on('cursor-move', (data) => {
            if (data.userId !== this.currentUserId) {
                callback(data);
            }
        });
    }
    
    onUndo(callback) {
        this.socket.on('undo', (data) => {
            if (data.userId !== this.currentUserId) {
                callback(data);
            }
        });
    }
    
    onRedo(callback) {
        this.socket.on('redo', (data) => {
            if (data.userId !== this.currentUserId) {
                callback(data);
            }
        });
    }
    
    onClearCanvas(callback) {
        this.socket.on('clear-canvas', (data) => {
            if (data.userId !== this.currentUserId) {
                callback(data);
            }
        });
    }
    
    getLatency() {
        return this.latency;
    }
    
    disconnect() {
        if (this.batchTimer) {
            clearInterval(this.batchTimer);
        }
        this.socket.disconnect();
    }
}


/**
 * Drawing State Management Module
 * Maintains canvas state, operation history, and handles conflict resolution
 */

class DrawingStateManager {
    constructor() {
        // Operation history for undo/redo
        this.operationHistory = [];
        this.maxHistorySize = 1000;
        
        // Track operations by user and path ID
        this.operationsByPath = new Map(); // pathId -> operation
        this.operationsByUser = new Map(); // userId -> [operations]
        
        // Undo/redo stacks per room
        this.undoStacks = new Map(); // roomId -> [operations]
        this.redoStacks = new Map(); // roomId -> [operations]
    }
    
    addOperation(roomId, operation) {
        if (!this.undoStacks.has(roomId)) {
            this.undoStacks.set(roomId, []);
            this.redoStacks.set(roomId, []);
        }
        
        const undoStack = this.undoStacks.get(roomId);
        const redoStack = this.redoStacks.get(roomId);
        
        // Add to history
        operation.id = `op_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        operation.timestamp = Date.now();
        operation.roomId = roomId;
        
        undoStack.push(operation);
        this.operationsByPath.set(operation.pathId, operation);
        
        // Track by user
        if (!this.operationsByUser.has(operation.userId)) {
            this.operationsByUser.set(operation.userId, []);
        }
        this.operationsByUser.get(operation.userId).push(operation);
        
        // Clear redo stack when new operation is added
        redoStack.length = 0;
        
        // Limit history size
        if (undoStack.length > this.maxHistorySize) {
            const removed = undoStack.shift();
            this.operationsByPath.delete(removed.pathId);
        }
        
        return operation;
    }
    
    performUndo(roomId, userId) {
        const undoStack = this.undoStacks.get(roomId);
        const redoStack = this.redoStacks.get(roomId);
        
        if (!undoStack || undoStack.length === 0) {
            return null;
        }
        
        // Find the last operation (could be from any user)
        const operation = undoStack.pop();
        redoStack.push(operation);
        
        return {
            operation,
            type: 'undo',
            userId: operation.userId,
            pathId: operation.pathId
        };
    }
    
    performRedo(roomId, userId) {
        const undoStack = this.undoStacks.get(roomId);
        const redoStack = this.redoStacks.get(roomId);
        
        if (!redoStack || redoStack.length === 0) {
            return null;
        }
        
        const operation = redoStack.pop();
        undoStack.push(operation);
        
        return {
            operation,
            type: 'redo',
            userId: operation.userId,
            pathId: operation.pathId
        };
    }
    
    // Conflict resolution: Handle when User A undoes User B's action
    resolveUndoConflict(roomId, userId, targetPathId) {
        const undoStack = this.undoStacks.get(roomId);
        if (!undoStack) return null;
        
        // Find the operation with the target path ID
        const operationIndex = undoStack.findIndex(op => op.pathId === targetPathId);
        if (operationIndex === -1) {
            return null;
        }
        
        // Remove the specific operation (not just the last one)
        const operation = undoStack.splice(operationIndex, 1)[0];
        const redoStack = this.redoStacks.get(roomId);
        redoStack.push(operation);
        
        return {
            operation,
            type: 'undo',
            userId: operation.userId,
            pathId: operation.pathId,
            requestedBy: userId
        };
    }
    
    clearCanvas(roomId) {
        if (this.undoStacks.has(roomId)) {
            this.undoStacks.get(roomId).length = 0;
            this.redoStacks.get(roomId).length = 0;
        }
        this.operationsByPath.clear();
    }
    
    getOperationHistory(roomId, limit = 100) {
        const undoStack = this.undoStacks.get(roomId);
        if (!undoStack) return [];
        
        return undoStack.slice(-limit);
    }
    
    getOperationsByUser(userId) {
        return this.operationsByUser.get(userId) || [];
    }
}

module.exports = DrawingStateManager;


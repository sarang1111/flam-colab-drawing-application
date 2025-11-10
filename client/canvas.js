/**
 * Canvas Drawing Module
 * Handles all canvas operations, path optimization, and efficient redrawing
 */

export class CanvasManager {
    constructor(canvasElement, cursorsOverlay) {
        // Validate required elements exist
        if (!canvasElement) {
            throw new Error('CanvasManager: canvasElement is required');
        }
        if (!cursorsOverlay) {
            throw new Error('CanvasManager: cursorsOverlay is required');
        }
        
        this.canvas = canvasElement;
        this.ctx = canvasElement.getContext('2d');
        
        // Check if canvas context is available (some browsers may not support 2d context)
        if (!this.ctx) {
            throw new Error('CanvasManager: 2d context not available. Browser may not support canvas.');
        }
        
        this.cursorsOverlay = cursorsOverlay;
        
        // Drawing state
        this.currentTool = 'brush';
        this.currentColor = '#000000';
        this.strokeWidth = 5;
        this.isDrawing = false;
        
        // Path optimization
        this.pendingPoints = [];
        this.lastDrawTime = 0;
        this.drawThrottle = 8; // ms between draws (for smooth 120fps)
        
        // Layer management for undo/redo
        this.layers = [];
        this.currentLayer = null;
        this.layerIdCounter = 0;
        
        // All completed paths (for undo/redo)
        this.allPaths = [];
        this.undonePaths = [];
        
        // Remote drawing states
        this.remoteDrawingStates = new Map();
        
        // Client-side prediction cache
        this.predictionCache = new Map();
        
        this.initializeCanvas();
        this.setupEventListeners();
    }
    
    initializeCanvas() {
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());
        
        // Optimize canvas rendering
        this.ctx.lineCap = 'round';
        this.ctx.lineJoin = 'round';
        this.ctx.strokeStyle = this.currentColor;
        this.ctx.lineWidth = this.strokeWidth;
        
        // Enable image smoothing for better quality
        this.ctx.imageSmoothingEnabled = true;
        this.ctx.imageSmoothingQuality = 'high';
    }
    
    resizeCanvas() {
        const container = this.canvas.parentElement;
        const maxWidth = container.clientWidth - 40;
        const maxHeight = container.clientHeight - 40;
        const size = Math.min(maxWidth, maxHeight, 1200);
        
        // Only resize if size changed
        if (this.canvas.width !== size || this.canvas.height !== size) {
            const oldWidth = this.canvas.width;
            const oldHeight = this.canvas.height;
            
            this.canvas.width = size;
            this.canvas.height = size;
            
            // Scale existing paths if canvas was resized
            if (oldWidth > 0 && oldHeight > 0) {
                const scaleX = size / oldWidth;
                const scaleY = size / oldHeight;
                this.scalePaths(scaleX, scaleY);
            }
            
            this.redrawCanvas();
        }
    }
    
    scalePaths(scaleX, scaleY) {
        this.allPaths.forEach(path => {
            path.points.forEach(point => {
                point.x *= scaleX;
                point.y *= scaleY;
            });
        });
    }
    
    setupEventListeners() {
        // Mouse events with throttling
        this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
        this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
        this.canvas.addEventListener('mouseup', () => this.handleMouseUp());
        this.canvas.addEventListener('mouseleave', () => this.handleMouseUp());
        
        // Touch events
        this.canvas.addEventListener('touchstart', (e) => {
            e.preventDefault();
            const touch = e.touches[0];
            this.handleMouseDown({
                clientX: touch.clientX,
                clientY: touch.clientY
            });
        });
        
        this.canvas.addEventListener('touchmove', (e) => {
            e.preventDefault();
            const touch = e.touches[0];
            this.handleMouseMove({
                clientX: touch.clientX,
                clientY: touch.clientY
            });
        });
        
        this.canvas.addEventListener('touchend', (e) => {
            e.preventDefault();
            this.handleMouseUp();
        });
    }
    
    getCanvasCoordinates(e) {
        // Validate event has required properties
        if (!e || typeof e.clientX !== 'number' || typeof e.clientY !== 'number') {
            console.warn('CanvasManager: Invalid event object for getCanvasCoordinates');
            return { x: 0, y: 0 };
        }
        
        try {
            const rect = this.canvas.getBoundingClientRect();
            
            // Prevent division by zero if canvas has no size
            if (rect.width === 0 || rect.height === 0) {
                console.warn('CanvasManager: Canvas has zero dimensions');
                return { x: 0, y: 0 };
            }
            
            const scaleX = this.canvas.width / rect.width;
            const scaleY = this.canvas.height / rect.height;
            
            const x = (e.clientX - rect.left) * scaleX;
            const y = (e.clientY - rect.top) * scaleY;
            
            // Clamp coordinates to canvas bounds to prevent out-of-bounds drawing
            return {
                x: Math.max(0, Math.min(x, this.canvas.width)),
                y: Math.max(0, Math.min(y, this.canvas.height))
            };
        } catch (error) {
            console.error('CanvasManager: Error calculating canvas coordinates', error);
            return { x: 0, y: 0 };
        }
    }
    
    // Path optimization: Smooth drawing using quadratic curves
    optimizePath(points) {
        if (points.length < 3) return points;
        
        const optimized = [points[0]];
        
        for (let i = 1; i < points.length - 1; i++) {
            const prev = points[i - 1];
            const curr = points[i];
            const next = points[i + 1];
            
            // Calculate control point for smooth curve
            const cpX = (prev.x + curr.x + next.x) / 3;
            const cpY = (prev.y + curr.y + next.y) / 3;
            
            optimized.push({ x: cpX, y: cpY });
        }
        
        optimized.push(points[points.length - 1]);
        return optimized;
    }
    
    handleMouseDown(e) {
        this.isDrawing = true;
        const coords = this.getCanvasCoordinates(e);
        
        this.currentLayer = {
            id: `layer_${Date.now()}_${this.layerIdCounter++}`,
            tool: this.currentTool,
            color: this.currentColor,
            width: this.strokeWidth,
            points: [coords],
            timestamp: Date.now()
        };
        
        this.pendingPoints = [coords];
        this.lastDrawTime = performance.now();
        
        // Emit start event
        if (this.onDrawStart) {
            this.onDrawStart({
                x: coords.x,
                y: coords.y,
                tool: this.currentTool,
                color: this.currentColor,
                width: this.strokeWidth
            });
        }
    }
    
    handleMouseMove(e) {
        const now = performance.now();
        const coords = this.getCanvasCoordinates(e);
        
        if (this.isDrawing) {
            // Throttle drawing for performance
            if (now - this.lastDrawTime >= this.drawThrottle) {
                this.pendingPoints.push(coords);
                
                // Draw locally with client-side prediction
                this.drawLocalSegment(
                    this.pendingPoints[this.pendingPoints.length - 2],
                    coords
                );
                
                if (this.currentLayer) {
                    this.currentLayer.points.push(coords);
                }
                
                this.lastDrawTime = now;
            }
            
            // Emit move event (batched)
            if (this.onDrawMove) {
                this.onDrawMove({
                    x: coords.x,
                    y: coords.y,
                    tool: this.currentTool,
                    color: this.currentColor,
                    width: this.strokeWidth
                });
            }
        }
        
        // Always emit cursor position
        if (this.onCursorMove) {
            this.onCursorMove(coords);
        }
    }
    
    handleMouseUp() {
        if (!this.isDrawing) return;
        
        this.isDrawing = false;
        
        if (this.currentLayer && this.currentLayer.points.length > 0) {
            // Optimize path before saving
            this.currentLayer.points = this.optimizePath(this.currentLayer.points);
            
            // Create path object
            const path = {
                id: `path_${Date.now()}_${this.currentLayer.id}`,
                layerId: this.currentLayer.id,
                tool: this.currentLayer.tool,
                color: this.currentLayer.color,
                width: this.currentLayer.width,
                points: [...this.currentLayer.points],
                timestamp: this.currentLayer.timestamp
            };
            
            this.allPaths.push(path);
            this.undonePaths = []; // Clear redo stack
            
            if (this.onDrawEnd) {
                this.onDrawEnd({
                    pathId: path.id,
                    layerId: path.layerId
                });
            }
            
            if (this.onHistoryChange) {
                this.onHistoryChange();
            }
        }
        
        this.currentLayer = null;
        this.pendingPoints = [];
    }
    
    drawLocalSegment(from, to) {
        // Validate input coordinates
        if (!from || !to || typeof from.x !== 'number' || typeof from.y !== 'number' ||
            typeof to.x !== 'number' || typeof to.y !== 'number') {
            console.warn('CanvasManager: Invalid coordinates for drawLocalSegment');
            return;
        }
        
        try {
            // Validate canvas context is still valid (may be lost in some edge cases)
            if (!this.ctx) {
                console.error('CanvasManager: Canvas context is null');
                return;
            }
            
            this.ctx.globalCompositeOperation = 
                this.currentTool === 'eraser' ? 'destination-out' : 'source-over';
            this.ctx.strokeStyle = this.currentColor;
            this.ctx.lineWidth = this.strokeWidth;
            
            this.ctx.beginPath();
            this.ctx.moveTo(from.x, from.y);
            this.ctx.lineTo(to.x, to.y);
            this.ctx.stroke();
        } catch (error) {
            // Canvas operations can fail if context is lost or invalid
            console.error('CanvasManager: Error drawing segment', error);
            // Don't throw - gracefully degrade by not drawing this segment
        }
    }
    
    // Handle remote drawing with client-side prediction
    handleRemoteDrawStart(data) {
        if (data.userId === this.currentUserId) return;
        
        this.remoteDrawingStates.set(data.userId, {
            x: data.x,
            y: data.y,
            tool: data.tool,
            color: data.color,
            width: data.width,
            path: {
                id: `path_${Date.now()}_${data.userId}`,
                tool: data.tool,
                color: data.color,
                width: data.width,
                points: [{ x: data.x, y: data.y }],
                userId: data.userId
            }
        });
    }
    
    handleRemoteDrawMove(data) {
        if (data.userId === this.currentUserId) return;
        
        const state = this.remoteDrawingStates.get(data.userId);
        if (!state) return;
        
        // Draw remote stroke
        this.ctx.globalCompositeOperation = 
            data.tool === 'eraser' ? 'destination-out' : 'source-over';
        this.ctx.strokeStyle = data.color;
        this.ctx.lineWidth = data.width;
        
        this.ctx.beginPath();
        this.ctx.moveTo(state.x, state.y);
        this.ctx.lineTo(data.x, data.y);
        this.ctx.stroke();
        
        state.x = data.x;
        state.y = data.y;
        
        if (state.path) {
            state.path.points.push({ x: data.x, y: data.y });
        }
    }
    
    handleRemoteDrawEnd(data) {
        if (data.userId === this.currentUserId) return;
        
        const state = this.remoteDrawingStates.get(data.userId);
        if (state && state.path && state.path.points.length > 0) {
            // Optimize and save remote path
            state.path.points = this.optimizePath(state.path.points);
            this.allPaths.push(state.path);
            this.undonePaths = [];
            
            if (this.onHistoryChange) {
                this.onHistoryChange();
            }
        }
        
        this.remoteDrawingStates.delete(data.userId);
    }
    
    // Efficient redrawing strategy
    redrawCanvas() {
        // Use requestAnimationFrame for smooth redraws
        if (this.redrawRequestId) {
            cancelAnimationFrame(this.redrawRequestId);
        }
        
        try {
            this.redrawRequestId = requestAnimationFrame(() => {
                try {
                    if (!this.ctx) {
                        console.error('CanvasManager: Cannot redraw - context is null');
                        return;
                    }
                    
                    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
                    
                    // Redraw all active paths - skip invalid paths
                    this.allPaths.forEach(path => {
                        try {
                            this.drawPath(path);
                        } catch (error) {
                            console.warn('CanvasManager: Error drawing path, skipping', error);
                            // Continue with other paths
                        }
                    });
                } catch (error) {
                    console.error('CanvasManager: Error in redrawCanvas', error);
                } finally {
                    this.redrawRequestId = null;
                }
            });
        } catch (error) {
            console.error('CanvasManager: Error scheduling redraw', error);
            this.redrawRequestId = null;
        }
    }
    
    drawPath(path) {
        // Validate path structure
        if (!path || !Array.isArray(path.points) || path.points.length === 0) {
            console.warn('CanvasManager: Invalid path object for drawPath');
            return;
        }
        
        // Validate required path properties
        if (typeof path.tool !== 'string' || typeof path.color !== 'string' || 
            typeof path.width !== 'number' || path.width <= 0) {
            console.warn('CanvasManager: Path missing required properties', path);
            return;
        }
        
        try {
            if (!this.ctx) {
                console.error('CanvasManager: Canvas context is null');
                return;
            }
            
            this.ctx.globalCompositeOperation = 
                path.tool === 'eraser' ? 'destination-out' : 'source-over';
            this.ctx.strokeStyle = path.color;
            this.ctx.lineWidth = path.width;
            this.ctx.lineCap = 'round';
            this.ctx.lineJoin = 'round';
            
            // Use quadratic curves for smoother rendering
            if (path.points.length === 1) {
                // Single point - draw a circle
                const point = path.points[0];
                if (typeof point.x === 'number' && typeof point.y === 'number') {
                    this.ctx.beginPath();
                    this.ctx.arc(point.x, point.y, path.width / 2, 0, Math.PI * 2);
                    this.ctx.fill();
                }
            } else {
                this.ctx.beginPath();
                const firstPoint = path.points[0];
                if (typeof firstPoint.x === 'number' && typeof firstPoint.y === 'number') {
                    this.ctx.moveTo(firstPoint.x, firstPoint.y);
                    
                    for (let i = 1; i < path.points.length; i++) {
                        const point = path.points[i];
                        if (typeof point.x !== 'number' || typeof point.y !== 'number') {
                            console.warn(`CanvasManager: Invalid point at index ${i}, skipping`);
                            continue;
                        }
                        
                        if (i === 1) {
                            this.ctx.lineTo(point.x, point.y);
                        } else {
                            // Use quadratic curves for smoother lines
                            const prev = path.points[i - 1];
                            if (prev && typeof prev.x === 'number' && typeof prev.y === 'number') {
                                const cpX = (prev.x + point.x) / 2;
                                const cpY = (prev.y + point.y) / 2;
                                this.ctx.quadraticCurveTo(prev.x, prev.y, cpX, cpY);
                            }
                        }
                    }
                    
                    this.ctx.stroke();
                }
            }
        } catch (error) {
            console.error('CanvasManager: Error drawing path', error);
            // Don't throw - allow other paths to be drawn
        }
    }
    
    // Undo/Redo with conflict resolution
    performUndo() {
        if (this.allPaths.length === 0) return null;
        
        const lastPath = this.allPaths.pop();
        this.undonePaths.push(lastPath);
        
        this.redrawCanvas();
        
        if (this.onHistoryChange) {
            this.onHistoryChange();
        }
        
        return lastPath;
    }
    
    performRedo() {
        if (this.undonePaths.length === 0) return null;
        
        const pathToRestore = this.undonePaths.pop();
        this.allPaths.push(pathToRestore);
        
        this.drawPath(pathToRestore);
        
        if (this.onHistoryChange) {
            this.onHistoryChange();
        }
        
        return pathToRestore;
    }
    
    // Handle remote undo/redo with conflict resolution
    handleRemoteUndo(data) {
        if (data.userId === this.currentUserId) return;
        
        // Find and remove the path that was undone
        // In a real system, we'd use path IDs from the server
        // For now, we'll undo the last path
        this.performUndo();
    }
    
    handleRemoteRedo(data) {
        if (data.userId === this.currentUserId) return;
        
        // In a real system, we'd restore the specific path by ID
        this.performRedo();
    }
    
    clearCanvas() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.allPaths = [];
        this.undonePaths = [];
        this.remoteDrawingStates.clear();
        
        if (this.onHistoryChange) {
            this.onHistoryChange();
        }
    }
    
    // Tool and style setters
    setTool(tool) {
        this.currentTool = tool;
        this.canvas.style.cursor = tool === 'eraser' ? 'grab' : 'crosshair';
    }
    
    setColor(color) {
        this.currentColor = color;
        this.ctx.strokeStyle = color;
    }
    
    setStrokeWidth(width) {
        this.strokeWidth = width;
        this.ctx.lineWidth = width;
    }
    
    setCurrentUserId(userId) {
        this.currentUserId = userId;
    }
    
    // Getters for UI
    canUndo() {
        return this.allPaths.length > 0;
    }
    
    canRedo() {
        return this.undonePaths.length > 0;
    }
}


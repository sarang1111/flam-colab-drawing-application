// Canvas setup
const canvas = document.getElementById('drawing-canvas');
const ctx = canvas.getContext('2d');
const cursorsOverlay = document.getElementById('cursors-overlay');

// Set canvas size
function resizeCanvas() {
    const container = canvas.parentElement;
    const maxWidth = container.clientWidth - 40;
    const maxHeight = container.clientHeight - 40;
    const size = Math.min(maxWidth, maxHeight, 1200);
    canvas.width = size;
    canvas.height = size;
    
    // Redraw everything after resize
    redrawCanvas();
}

resizeCanvas();
window.addEventListener('resize', resizeCanvas);

// Socket.io connection
const socket = io();

// Application state
let currentTool = 'brush';
let currentColor = '#000000';
let strokeWidth = 5;
let isDrawing = false;
let lastX = 0;
let lastY = 0;
let currentUserId = null;
let currentUserColor = null;
let onlineUsers = new Map();

// Drawing history for undo/redo - operation-based approach
let allPaths = []; // All completed paths
let undonePaths = []; // Paths that have been undone (for redo)
let pathIdCounter = 0;
const MAX_HISTORY = 100;
let currentPath = null;

// Initialize canvas
ctx.lineCap = 'round';
ctx.lineJoin = 'round';
ctx.strokeStyle = currentColor;
ctx.lineWidth = strokeWidth;

// Tool selection
document.getElementById('brush-tool').addEventListener('click', () => {
    currentTool = 'brush';
    canvas.style.cursor = 'crosshair';
    document.getElementById('brush-tool').classList.add('active');
    document.getElementById('eraser-tool').classList.remove('active');
});

document.getElementById('eraser-tool').addEventListener('click', () => {
    currentTool = 'eraser';
    canvas.style.cursor = 'grab';
    document.getElementById('eraser-tool').classList.add('active');
    document.getElementById('brush-tool').classList.remove('active');
});

// Color picker
const colorPicker = document.getElementById('color-picker');
colorPicker.addEventListener('input', (e) => {
    currentColor = e.target.value;
    ctx.strokeStyle = currentColor;
});

// Color presets
document.querySelectorAll('.color-preset').forEach(preset => {
    preset.addEventListener('click', () => {
        const color = preset.dataset.color;
        currentColor = color;
        colorPicker.value = color;
        ctx.strokeStyle = currentColor;
    });
});

// Stroke width
const strokeWidthSlider = document.getElementById('stroke-width');
const strokeWidthValue = document.getElementById('stroke-width-value');
strokeWidthSlider.addEventListener('input', (e) => {
    strokeWidth = parseInt(e.target.value);
    strokeWidthValue.textContent = `${strokeWidth}px`;
    ctx.lineWidth = strokeWidth;
});

// Drawing functions
function getCanvasCoordinates(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    
    return {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY
    };
}

function startDrawing(e) {
    isDrawing = true;
    const coords = getCanvasCoordinates(e);
    lastX = coords.x;
    lastY = coords.y;
    
    currentPath = {
        tool: currentTool,
        color: currentColor,
        width: strokeWidth,
        points: [{ x: lastX, y: lastY }],
        userId: currentUserId
    };
    
    socket.emit('draw-start', {
        x: lastX,
        y: lastY,
        tool: currentTool,
        color: currentColor,
        width: strokeWidth
    });
}

function draw(e) {
    if (!isDrawing) return;
    
    const coords = getCanvasCoordinates(e);
    const currentX = coords.x;
    const currentY = coords.y;
    
    // Draw locally
    ctx.globalCompositeOperation = currentTool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = currentColor;
    ctx.lineWidth = strokeWidth;
    
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(currentX, currentY);
    ctx.stroke();
    
    // Add point to current path
    if (currentPath) {
        currentPath.points.push({ x: currentX, y: currentY });
    }
    
    // Emit drawing event
    socket.emit('draw-move', {
        x: currentX,
        y: currentY,
        tool: currentTool,
        color: currentColor,
        width: strokeWidth
    });
    
    lastX = currentX;
    lastY = currentY;
}

function stopDrawing() {
    if (!isDrawing) return;
    
    isDrawing = false;
    
    // Save path to history
    if (currentPath && currentPath.points.length > 0) {
        currentPath.id = `path_${Date.now()}_${currentUserId}`;
        allPaths.push(currentPath);
        undonePaths = []; // Clear redo stack when new action happens
        updateUndoRedoButtons();
    }
    
    socket.emit('draw-end', {
        pathId: currentPath ? currentPath.id : null
    });
    currentPath = null;
}

// Mouse events
canvas.addEventListener('mousedown', startDrawing);
canvas.addEventListener('mousemove', (e) => {
    if (isDrawing) {
        draw(e);
    }
    
    // Send cursor position
    const coords = getCanvasCoordinates(e);
    socket.emit('cursor-move', {
        x: coords.x,
        y: coords.y
    });
});
canvas.addEventListener('mouseup', stopDrawing);
canvas.addEventListener('mouseleave', stopDrawing);

// Touch events for mobile
canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const touch = e.touches[0];
    const mouseEvent = new MouseEvent('mousedown', {
        clientX: touch.clientX,
        clientY: touch.clientY
    });
    canvas.dispatchEvent(mouseEvent);
});

canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    const touch = e.touches[0];
    const mouseEvent = new MouseEvent('mousemove', {
        clientX: touch.clientX,
        clientY: touch.clientY
    });
    canvas.dispatchEvent(mouseEvent);
});

canvas.addEventListener('touchend', (e) => {
    e.preventDefault();
    const mouseEvent = new MouseEvent('mouseup', {});
    canvas.dispatchEvent(mouseEvent);
});

// Socket event handlers
let remoteDrawingState = new Map(); // Track remote drawing states

socket.on('user-connected', (data) => {
    currentUserId = data.userId;
    currentUserColor = data.color;
    document.getElementById('current-user').textContent = `${data.userName} (You)`;
    
    // Add all online users
    data.onlineUsers.forEach(user => {
        addUser(user);
    });
});

socket.on('user-joined', (user) => {
    addUser(user);
});

socket.on('user-left', (data) => {
    // Find userId from socketId before removing user
    let userIdToRemove = null;
    for (const [id, user] of onlineUsers.entries()) {
        if (user.socketId === data.socketId) {
            userIdToRemove = id;
            break;
        }
    }
    
    removeUser(data.socketId);
    if (userIdToRemove) {
        removeCursor(userIdToRemove);
    }
});

socket.on('draw-start', (data) => {
    if (data.userId === currentUserId) return;
    
    remoteDrawingState.set(data.userId, {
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
});

socket.on('draw-move', (data) => {
    if (data.userId === currentUserId) return;
    
    const state = remoteDrawingState.get(data.userId);
    if (!state) return;
    
    ctx.globalCompositeOperation = data.tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = data.color;
    ctx.lineWidth = data.width;
    
    ctx.beginPath();
    ctx.moveTo(state.x, state.y);
    ctx.lineTo(data.x, data.y);
    ctx.stroke();
    
    state.x = data.x;
    state.y = data.y;
    
    // Add point to path
    if (state.path) {
        state.path.points.push({ x: data.x, y: data.y });
    }
});

socket.on('draw-end', (data) => {
    if (data.userId === currentUserId) return;
    
    const state = remoteDrawingState.get(data.userId);
    if (state && state.path) {
        // Save the completed path
        allPaths.push(state.path);
        undonePaths = []; // Clear redo stack when new action happens
        updateUndoRedoButtons();
    }
    
    remoteDrawingState.delete(data.userId);
});

socket.on('cursor-move', (data) => {
    if (data.userId === currentUserId) return;
    updateCursor(data.userId, data.x, data.y, data.color);
});

socket.on('undo', (data) => {
    // Only perform undo if it wasn't initiated by this user
    // (to avoid double undo when user clicks undo button)
    if (data.userId !== currentUserId) {
        performUndo();
    }
});

socket.on('redo', (data) => {
    // Only perform redo if it wasn't initiated by this user
    if (data.userId !== currentUserId) {
        performRedo();
    }
});

socket.on('clear-canvas', (data) => {
    if (data.userId === currentUserId) return;
    clearCanvas();
});

// Cursor management
function updateCursor(userId, x, y, color) {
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
        const user = onlineUsers.get(userId);
        label.textContent = user ? user.name : userId;
        cursorEl.appendChild(label);
    }
    
    cursorEl.style.left = `${screenX}px`;
    cursorEl.style.top = `${screenY}px`;
    cursorEl.style.borderColor = color;
    cursorEl.style.background = color;
    cursorEl.style.opacity = '0.7';
    
    // Hide cursor after 2 seconds of no movement
    clearTimeout(cursorEl.hideTimeout);
    cursorEl.hideTimeout = setTimeout(() => {
        cursorEl.style.opacity = '0';
    }, 2000);
}

function removeCursor(userId) {
    const cursorEl = document.getElementById(`cursor-${userId}`);
    if (cursorEl) {
        cursorEl.remove();
    }
}

// User management
function addUser(user) {
    onlineUsers.set(user.id, user);
    updateUsersList();
}

function removeUser(socketId) {
    for (const [id, user] of onlineUsers.entries()) {
        if (user.socketId === socketId) {
            onlineUsers.delete(id);
            break;
        }
    }
    updateUsersList();
}

function updateUsersList() {
    const usersList = document.getElementById('users-list');
    usersList.innerHTML = '';
    
    onlineUsers.forEach((user, id) => {
        const userItem = document.createElement('div');
        userItem.className = 'user-item';
        if (id === currentUserId) {
            userItem.classList.add('current-user');
        }
        
        userItem.innerHTML = `
            <div class="user-color-indicator" style="background-color: ${user.color};"></div>
            <span class="user-name">${user.name}${id === currentUserId ? ' (You)' : ''}</span>
        `;
        
        usersList.appendChild(userItem);
    });
}

// Undo/Redo system - operation-based
function performUndo() {
    if (allPaths.length === 0) return;
    
    // Remove the last path and add it to undone paths
    const lastPath = allPaths.pop();
    undonePaths.push(lastPath);
    
    // Redraw canvas without the undone path
    redrawCanvas();
    updateUndoRedoButtons();
}

function performRedo() {
    if (undonePaths.length === 0) return;
    
    // Restore the last undone path
    const pathToRestore = undonePaths.pop();
    allPaths.push(pathToRestore);
    
    // Redraw the path
    drawPath(pathToRestore);
    updateUndoRedoButtons();
}

function redrawCanvas() {
    // Clear canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    // Redraw all active paths
    allPaths.forEach(path => {
        drawPath(path);
    });
}

function drawPath(path) {
    if (!path || path.points.length === 0) return;
    
    ctx.globalCompositeOperation = path.tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = path.color;
    ctx.lineWidth = path.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    
    ctx.beginPath();
    ctx.moveTo(path.points[0].x, path.points[0].y);
    
    for (let i = 1; i < path.points.length; i++) {
        ctx.lineTo(path.points[i].x, path.points[i].y);
    }
    
    ctx.stroke();
}

function updateUndoRedoButtons() {
    document.getElementById('undo-btn').disabled = allPaths.length === 0;
    document.getElementById('redo-btn').disabled = undonePaths.length === 0;
}

// Action buttons
document.getElementById('undo-btn').addEventListener('click', () => {
    if (allPaths.length > 0) {
        performUndo();
        socket.emit('undo', {});
    }
});

document.getElementById('redo-btn').addEventListener('click', () => {
    if (undonePaths.length > 0) {
        performRedo();
        socket.emit('redo', {});
    }
});

document.getElementById('clear-btn').addEventListener('click', () => {
    if (confirm('Clear the entire canvas? This will affect all users.')) {
        clearCanvas();
        socket.emit('clear-canvas', {});
    }
});

function clearCanvas() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    allPaths = [];
    undonePaths = [];
    updateUndoRedoButtons();
}

// Initialize buttons
updateUndoRedoButtons();


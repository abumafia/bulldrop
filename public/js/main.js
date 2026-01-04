// Main application logic
class BulldropApp {
    constructor() {
        this.apiBase = '/api';
    }
    
    async fetchWithAuth(endpoint, options = {}) {
        const token = localStorage.getItem('token');
        const headers = {
            'Content-Type': 'application/json',
            ...options.headers
        };
        
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        
        const response = await fetch(`${this.apiBase}${endpoint}`, {
            ...options,
            headers
        });
        
        if (response.status === 401) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            window.location.href = '/login.html';
            return null;
        }
        
        return response;
    }
    
    async createPost(data) {
        const formData = new FormData();
        Object.keys(data).forEach(key => {
            if (key === 'image' && data[key] instanceof File) {
                formData.append('image', data[key]);
            } else {
                formData.append(key, data[key]);
            }
        });
        
        const response = await this.fetchWithAuth('/content', {
            method: 'POST',
            body: formData
        });
        
        return response ? response.json() : null;
    }
    
    async likePost(postId) {
        const response = await this.fetchWithAuth(`/content/${postId}/like`, {
            method: 'POST'
        });
        
        return response ? response.json() : null;
    }
    
    async deletePost(postId) {
        const response = await this.fetchWithAuth(`/content/${postId}`, {
            method: 'DELETE'
        });
        
        return response ? response.json() : null;
    }
    
    async updateProfile(data) {
        const response = await this.fetchWithAuth('/profile', {
            method: 'PUT',
            body: JSON.stringify(data)
        });
        
        return response ? response.json() : null;
    }
}

// Initialize app
const app = new BulldropApp();
window.BulldropApp = app;

// Utility functions
function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `fixed top-4 right-4 px-6 py-3 rounded-lg shadow-lg z-50 animate__animated animate__fadeInRight ${
        type === 'success' ? 'bg-green-600' : 'bg-red-600'
    }`;
    toast.textContent = message;
    document.body.appendChild(toast);
    
    setTimeout(() => {
        toast.classList.replace('animate__fadeInRight', 'animate__fadeOutRight');
        setTimeout(() => toast.remove(), 500);
    }, 3000);
}

function formatDate(dateString) {
    const date = new Date(dateString);
    const now = new Date();
    const diff = now - date;
    
    const minute = 60 * 1000;
    const hour = minute * 60;
    const day = hour * 24;
    
    if (diff < minute) return 'Just now';
    if (diff < hour) return `${Math.floor(diff / minute)}m ago`;
    if (diff < day) return `${Math.floor(diff / hour)}h ago`;
    if (diff < day * 7) return `${Math.floor(diff / day)}d ago`;
    
    return date.toLocaleDateString();
}

// Image handling
async function resizeImage(file, maxWidth = 800, maxHeight = 800) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = (event) => {
            const img = new Image();
            img.src = event.target.result;
            img.onload = () => {
                const canvas = document.createElement('canvas');
                let width = img.width;
                let height = img.height;
                
                if (width > height) {
                    if (width > maxWidth) {
                        height *= maxWidth / width;
                        width = maxWidth;
                    }
                } else {
                    if (height > maxHeight) {
                        width *= maxHeight / height;
                        height = maxHeight;
                    }
                }
                
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                
                canvas.toBlob(resolve, 'image/jpeg', 0.8);
            };
        };
        reader.onerror = reject;
    });
}
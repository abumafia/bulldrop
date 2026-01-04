// Authentication helper functions
class Auth {
    static isAuthenticated() {
        return !!localStorage.getItem('token');
    }
    
    static getToken() {
        return localStorage.getItem('token');
    }
    
    static getUser() {
        const user = localStorage.getItem('user');
        return user ? JSON.parse(user) : null;
    }
    
    static async validateToken() {
        const token = this.getToken();
        if (!token) return false;
        
        try {
            const response = await fetch('/api/me', {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });
            return response.ok;
        } catch (error) {
            return false;
        }
    }
    
    static redirectIfUnauthenticated() {
        if (!this.isAuthenticated()) {
            window.location.href = '/login.html';
        }
    }
    
    static redirectIfNotAdmin() {
        const user = this.getUser();
        if (!user || user.role !== 'admin') {
            window.location.href = '/';
        }
    }
}

// Protected page initialization
document.addEventListener('DOMContentLoaded', function() {
    const protectedPages = ['dashboard.html', 'profile.html', 'admin.html'];
    const currentPage = window.location.pathname.split('/').pop();
    
    if (protectedPages.includes(currentPage)) {
        if (!Auth.isAuthenticated()) {
            window.location.href = '/login.html';
            return;
        }
        
        if (currentPage === 'admin.html') {
            Auth.redirectIfNotAdmin();
        }
    }
});

// auth.js
async function checkAuth() {
    const token = localStorage.getItem('token');
    if (!token) return false;

    try {
        const res = await fetch('/api/me', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        return res.ok;
    } catch {
        return false;
    }
}
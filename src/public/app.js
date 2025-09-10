class VoiceAssistant {
    constructor() {
        this.peerConnection = null;
        this.dataChannel = null;
        this.mediaStream = null;
        this.audioElement = null;
        this.isRecording = false;
        this.isStartingRecording = false; // Prevent duplicate recording starts
        this.isStoppingRecording = false; // Prevent duplicate stop attempts
        this.isAuthenticated = false;
        this.isR1Device = this.detectR1Device();
        this.agentConfig = null;
        this.currentVolume = 1.0; // Default volume
        this.descopeSdk = null; // Descope SDK instance for hybrid approach
        
        this.initializeElements();
        this.initializeAuth();
        this.attachEventListeners();
        
        // Initialize R1 hardware support
        // Always try to initialize in case we're on R1 but detection failed
        // The events simply won't fire on non-R1 devices
        setTimeout(() => {
            this.initializeR1Hardware();
            
            // For R1 devices, also ensure the page is properly focused
            if (this.isR1Device) {
                // Try to focus on the main container or voice button
                if (this.voiceBtn) {
                    console.log('R1: Focusing on voice button');
                    this.voiceBtn.focus();
                } else if (this.mainContainer) {
                    console.log('R1: Focusing on main container');
                    this.mainContainer.focus();
                }
            }
        }, 100);
    }

    detectR1Device() {
        // Check multiple indicators for R1 device
        const isR1BySize = window.innerWidth === 240 && window.innerHeight === 282;
        const hasCreationStorage = typeof window.creationStorage !== 'undefined';
        const isR1 = isR1BySize || hasCreationStorage;
        
        console.log(`R1 Device Detection: width=${window.innerWidth}, height=${window.innerHeight}, hasCreationStorage=${hasCreationStorage}, isR1=${isR1}`);
        return isR1;
    }

    initializeElements() {
        this.loginContainer = document.getElementById('login-container');
        this.mainContainer = document.getElementById('main-container');
        this.r1View = document.getElementById('r1-view');
        this.desktopView = document.getElementById('desktop-view');
        this.settingsModal = document.getElementById('settings-modal');
        this.descopeContainer = document.getElementById('descope-container');
        this.loginError = document.getElementById('login-error');
        this.agentDisplayModal = document.getElementById('agent-display-modal');
        this.agentDisplayContent = document.getElementById('agent-display-content');
        
        // Dropdown menus
        this.r1Dropdown = document.getElementById('r1-dropdown');
        this.desktopDropdown = document.getElementById('desktop-dropdown');
        
        this.logoutBtn = document.getElementById('logout-btn');
        this.settingsBtn = document.getElementById('settings-btn');
        this.voiceBtn = document.getElementById(this.isR1Device ? 'voice-btn' : 'desktop-voice-btn');
        this.statusEl = document.getElementById(this.isR1Device ? 'status' : 'desktop-status');
    }

    async initializeAuth() {
        // Get the project ID first as we'll need it for SDK initialization
        const projectId = await this.getDescopeProjectId();
        if (!projectId) {
            this.showLoginError('Authentication service not configured. Please contact support.');
            const loading = document.querySelector('.loading');
            if (loading) loading.style.display = 'none';
            return;
        }
        
        // Initialize Descope SDK first for session management
        // This needs to happen before any auth checks to properly restore tokens
        if (typeof window.Descope !== 'undefined') {
            try {
                this.descopeSdk = window.Descope({
                    projectId: projectId,
                    persistTokens: true,      // Store tokens in localStorage
                    autoRefresh: true,        // Auto-refresh tokens before expiry
                    storeLastAuthenticatedUser: true,
                    sessionTokenViaCookie: false  // We manage cookies server-side
                });
                
                console.log('Descope SDK initialized successfully');
                
                // Set up session monitoring
                this.descopeSdk.onSessionTokenChange((newSession, oldSession) => {
                    console.log('Session token changed', { hasNew: !!newSession, hadOld: !!oldSession });
                    if (!newSession && oldSession) {
                        // Session expired or logged out
                        this.handleSessionExpired();
                    }
                });
                
                this.descopeSdk.onIsAuthenticatedChange((isAuthenticated) => {
                    console.log('Authentication state changed:', isAuthenticated);
                });
                
                // Log current auth state
                console.log('Initial auth state:', {
                    isAuthenticated: this.descopeSdk.isAuthenticated(),
                    hasSessionToken: !!this.descopeSdk.getSessionToken(),
                    hasRefreshToken: !!this.descopeSdk.getRefreshToken()
                });
            } catch (error) {
                console.error('Failed to initialize Descope SDK:', error);
                this.descopeSdk = null;
            }
        } else {
            console.warn('Descope SDK not loaded, using Web Component only');
        }
        
        // Check if we have Descope callback parameters in the URL
        // These need to be processed even if user is already logged in
        const urlParams = new URLSearchParams(window.location.search);
        const hasDescopeCallback = urlParams.has('t') || // Magic/enchanted link token
                                   urlParams.has('code') || // OAuth code
                                   urlParams.has('saml'); // SAML response
        
        if (hasDescopeCallback) {
            console.log('Descope callback detected, processing authentication flow...');
            // Initialize the Web Component to process the callback
            this.initializeDescopeWebComponent(projectId);
            return;
        }
        
        // Check if Descope SDK has valid stored tokens
        if (this.descopeSdk) {
            // According to the Web JS SDK docs, we should check if authenticated first
            const isAuthenticated = this.descopeSdk.isAuthenticated();
            
            if (isAuthenticated) {
                // Get the current session and refresh tokens
                const sessionToken = this.descopeSdk.getSessionToken();
                const refreshToken = this.descopeSdk.getRefreshToken();
                
                if (sessionToken) {
                    console.log('Found stored Descope tokens, validating with backend...');
                    try {
                        // Send tokens to backend for validation and session creation
                        const response = await fetch('/api/auth/login', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            credentials: 'include',
                            body: JSON.stringify({ 
                                sessionToken: sessionToken,
                                refreshToken: refreshToken 
                            })
                        });
                        
                        if (response.ok) {
                            const data = await response.json();
                            
                            // For R1 devices, save session to secure storage
                            if (this.isR1Device && data.sessionId) {
                                await this.saveSessionToSecureStorage(data.sessionId);
                            }
                            
                            this.onAuthSuccess(data.user);
                            return;
                        } else {
                            // Tokens are invalid, clear them
                            console.log('Stored tokens are invalid, clearing...');
                            await this.descopeSdk.logout();
                        }
                    } catch (error) {
                        console.error('Failed to validate stored tokens:', error);
                        // Clear invalid tokens
                        await this.descopeSdk.logout();
                    }
                }
            }
        }
        
        // For R1 devices, check secure storage
        if (this.isR1Device && window.creationStorage) {
            try {
                const storedSession = await this.loadSessionFromSecureStorage();
                if (storedSession) {
                    console.log('R1: Session found in secure storage');
                    // Send the stored session to the server to validate and set cookie
                    const response = await fetch('/api/auth/restore-session', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'include',
                        body: JSON.stringify({ sessionId: storedSession })
                    });
                    
                    if (response.ok) {
                        const user = await response.json();
                        console.log('R1: Session restored from secure storage');
                        this.onAuthSuccess(user);
                        return;
                    }
                }
            } catch (error) {
                console.error('R1: Failed to restore from secure storage:', error);
            }
        }
        
        // Check existing session via cookie
        // The server will read the httpOnly cookie; we can't read it from JavaScript
        try {
            const response = await fetch('/api/auth/me', {
                credentials: 'include'  // Include cookies in the request
            });
            if (response.ok) {
                const user = await response.json();
                console.log('Session restored for user:', user);
                this.onAuthSuccess(user);
                return;
            }
        } catch (error) {
            console.error('Auth check failed:', error);
        }
        
        // Initialize Descope Web Component for login if not authenticated
        this.initializeDescopeWebComponent(projectId);
    }
    
    initializeDescopeWebComponent(projectId) {
        // Create the descope-wc element dynamically with the project ID
        const descopeWc = document.createElement('descope-wc');
        descopeWc.setAttribute('project-id', projectId);
        descopeWc.setAttribute('flow-id', 'sign-up-or-in');
        descopeWc.setAttribute('theme', 'light');
        descopeWc.setAttribute('debug', 'false');
        descopeWc.setAttribute('auto-focus', 'true');
        
        // Add event listeners before appending
        descopeWc.addEventListener('success', async (e) => {
            console.log('Descope success:', e.detail);
            // The success event returns the JWT directly in e.detail
            if (e.detail && e.detail.sessionJwt) {
                // Store tokens in SDK for future use
                if (this.descopeSdk && e.detail.sessionJwt) {
                    // The SDK will automatically store these if persistTokens is true
                    console.log('Storing tokens in Descope SDK');
                }
                await this.handleDescopeAuth(e.detail);
            }
        });
        
        // The Web Component handles enchanted links internally as part of the flow
        // It will show the link ID to the user and handle polling automatically
        // We just need to listen for the success event which fires after verification
        
        descopeWc.addEventListener('error', (e) => {
            console.error('Descope error:', e.detail);
            // Comprehensive error handling as per best practices
            const errorMessage = e.detail?.errorMessage || 
                                e.detail?.error?.message || 
                                'Authentication failed. Please try again.';
            this.showLoginError(errorMessage);
        });
        
        descopeWc.addEventListener('ready', () => {
            console.log('Descope ready');
            const loading = document.querySelector('.loading');
            if (loading) loading.style.display = 'none';
        });
        
        // Auto-refresh token support
        descopeWc.addEventListener('token-refresh', () => {
            console.log('Token refreshed');
            // Handle token refresh if needed
        });
        
        // Clear the container and append the component
        const container = document.getElementById('descope-container');
        if (container) {
            container.innerHTML = '';
            container.appendChild(descopeWc);
        }
    }

    attachEventListeners() {
        // Hamburger menu buttons
        document.getElementById('r1-menu-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleDropdown('r1');
        });
        
        document.getElementById('desktop-menu-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleDropdown('desktop');
        });
        
        // Menu items
        this.logoutBtn?.addEventListener('click', () => {
            this.closeDropdowns();
            this.logout();
        });
        this.settingsBtn?.addEventListener('click', () => {
            this.closeDropdowns();
            this.showSettings();
        });
        
        // R1 device menu items
        document.getElementById('r1-logout-btn')?.addEventListener('click', () => {
            this.closeDropdowns();
            this.logout();
        });
        document.getElementById('r1-settings-btn')?.addEventListener('click', () => {
            this.closeDropdowns();
            this.showSettings();
        });
        
        // Close dropdowns when clicking outside
        document.addEventListener('click', () => {
            this.closeDropdowns();
        });
        
        this.voiceBtn?.addEventListener('click', () => this.toggleRecording());
        
        document.getElementById('close-settings')?.addEventListener('click', () => {
            this.settingsModal.classList.add('hidden');
        });
        
        document.getElementById('settings-form')?.addEventListener('submit', (e) => {
            e.preventDefault();
            this.saveSettings();
        });
        
        // Agent display modal close button
        document.getElementById('close-agent-display')?.addEventListener('click', () => {
            this.hideAgentDisplay();
        });
        
        // Close modal on ESC key
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !this.agentDisplayModal.classList.contains('hidden')) {
                this.hideAgentDisplay();
            }
        });

        // Handle app resume/visibility changes - important for R1 devices
        document.addEventListener('visibilitychange', async () => {
            if (document.visibilityState === 'visible' && this.isAuthenticated) {
                console.log('App resumed, reloading agent configuration...');
                
                // Check if session is still valid
                try {
                    const response = await fetch('/api/auth/me', {
                        credentials: 'include'
                    });
                    
                    if (response.ok) {
                        // Session is still valid, reload agent config
                        await this.loadAgentConfig();
                        console.log('Agent configuration reloaded after resume');
                    } else {
                        // Session expired while app was in background
                        console.error('Session expired while app was in background');
                        this.handleSessionExpired();
                    }
                } catch (error) {
                    console.error('Failed to check session on resume:', error);
                }
            }
        });

        // Handle page focus events (for desktop browsers)
        window.addEventListener('focus', async () => {
            if (this.isAuthenticated && !this.isR1Device) {
                console.log('Window focused, checking session...');
                
                // Only reload config if we haven't checked recently (debounce)
                const now = Date.now();
                if (!this.lastFocusCheck || now - this.lastFocusCheck > 5000) {
                    this.lastFocusCheck = now;
                    
                    try {
                        const response = await fetch('/api/auth/me', {
                            credentials: 'include'
                        });
                        
                        if (!response.ok) {
                            console.error('Session expired while window was unfocused');
                            this.handleSessionExpired();
                        }
                    } catch (error) {
                        console.error('Failed to check session on focus:', error);
                    }
                }
            }
        });

        if (this.isR1Device) {
            this.r1View.classList.remove('hidden');
            this.desktopView.classList.add('hidden');
        } else {
            this.r1View.classList.add('hidden');
            this.desktopView.classList.remove('hidden');
        }
    }
    
    initializeR1Hardware() {
        console.log('Initializing R1 hardware support...');
        
        // Auto-tap center of screen to ensure focus and activate the WebView
        // This helps prevent the first hardware button press from hanging
        setTimeout(() => {
            if (typeof TouchEventHandler !== 'undefined') {
                console.log('R1: Simulating center tap to activate WebView');
                const centerX = window.innerWidth / 2;
                const centerY = window.innerHeight / 2;
                
                try {
                    TouchEventHandler.postMessage(JSON.stringify({
                        type: 'tap',
                        x: centerX,
                        y: centerY
                    }));
                    console.log(`R1: Tapped at (${centerX}, ${centerY})`);
                } catch (error) {
                    console.error('R1: Failed to simulate tap:', error);
                }
            } else {
                console.log('R1: TouchEventHandler not available');
            }
        }, 500); // Wait 500ms for page to fully load
        
        // Store reference to this for use in event handlers
        const self = this;
        
        // PTT Button (side button) for starting/stopping recording
        let lastSideClickTime = 0;
        const sideClickHandler = function() {
            // Debounce rapid clicks (within 500ms)
            const now = Date.now();
            if (now - lastSideClickTime < 500) {
                console.log('Ignoring rapid sideClick');
                return;
            }
            lastSideClickTime = now;
            
            console.log('sideClick event triggered!');
            console.log('Modal element:', self.agentDisplayModal);
            console.log('Modal hidden class:', self.agentDisplayModal?.classList.contains('hidden'));
            
            // If modal is open, close it
            if (self.agentDisplayModal && !self.agentDisplayModal.classList.contains('hidden')) {
                console.log('Closing agent display modal');
                self.hideAgentDisplay();
            } else {
                console.log('Toggling recording');
                self.toggleRecording();
            }
        };
        
        // Long press could be used for continuous recording mode
        const longPressStartHandler = function() {
            console.log('longPressStart event triggered!');
            if (!self.isRecording && !self.isStartingRecording) {
                console.log('Starting recording from long press');
                self.startRecording();
            } else {
                console.log('Already recording or starting, ignoring long press');
            }
        };
        
        const longPressEndHandler = function() {
            console.log('longPressEnd event triggered!');
            // Could implement push-to-talk mode here if desired
        };
        
        window.addEventListener('sideClick', sideClickHandler, false);
        window.addEventListener('longPressStart', longPressStartHandler, false);
        window.addEventListener('longPressEnd', longPressEndHandler, false);
        
        // Mark as initialized to prevent double initialization
        this.r1HardwareInitialized = true;
        
        console.log('R1 hardware event listeners attached');
        
        // Test if we can manually trigger the event (for debugging)
        window.testPTT = () => {
            console.log('Manually triggering sideClick event');
            window.dispatchEvent(new Event('sideClick'));
        };
        
        // Scroll wheel for volume control
        window.addEventListener('scrollUp', () => {
            // If modal is open, allow scrolling content instead of volume
            if (!this.agentDisplayModal.classList.contains('hidden')) {
                this.agentDisplayContent.scrollTop -= 30;
            } else {
                this.adjustVolume(0.1); // Increase volume by 10%
            }
        });
        
        window.addEventListener('scrollDown', () => {
            // If modal is open, allow scrolling content instead of volume
            if (!this.agentDisplayModal.classList.contains('hidden')) {
                this.agentDisplayContent.scrollTop += 30;
            } else {
                this.adjustVolume(-0.1); // Decrease volume by 10%
            }
        });
    }
    
    adjustVolume(delta) {
        this.currentVolume = Math.max(0, Math.min(1, this.currentVolume + delta));
        
        if (this.audioElement) {
            this.audioElement.volume = this.currentVolume;
        }
        
        // Show volume feedback with visual indicator
        const volumePercent = Math.round(this.currentVolume * 100);
        const volumeBars = this.getVolumeBars(this.currentVolume);
        this.updateStatus(`${volumeBars} ${volumePercent}%`);
        
        // Clear volume display after 1 second
        clearTimeout(this.volumeDisplayTimeout);
        this.volumeDisplayTimeout = setTimeout(() => {
            if (this.isRecording) {
                this.updateStatus('Listening...');
            } else {
                this.updateStatus('Ready');
            }
        }, 1000);
    }
    
    getVolumeBars(volume) {
        const bars = 5;
        const filled = Math.round(volume * bars);
        let indicator = '';
        for (let i = 0; i < bars; i++) {
            indicator += i < filled ? '▮' : '▯';
        }
        return indicator;
    }

    showLoginError(message) {
        this.loginError.textContent = message;
        this.loginError.classList.remove('hidden');
        this.loginError.style.backgroundColor = ''; // Reset to default error styling
        this.loginError.style.color = '';
        setTimeout(() => {
            this.loginError.classList.add('hidden');
        }, 5000);
    }
    
    showLoginMessage(message) {
        this.loginError.textContent = message;
        this.loginError.classList.remove('hidden');
        this.loginError.style.backgroundColor = '#f0f8ff'; // Light blue for info messages
        this.loginError.style.color = '#0066cc';
    }
    

    async handleDescopeAuth(authInfo) {
        try {
            // Handle both direct tokens and nested response structures
            const sessionJwt = authInfo.sessionJwt || authInfo.data?.sessionJwt;
            const refreshJwt = authInfo.refreshJwt || authInfo.data?.refreshJwt;
            
            if (!sessionJwt) {
                console.error('No session token in auth info:', authInfo);
                throw new Error('No session token received');
            }
            
            console.log('Sending tokens to backend');
            
            // IMPORTANT: Store tokens in Descope SDK for future use
            // The SDK should automatically persist these if persistTokens is true
            if (this.descopeSdk && sessionJwt) {
                try {
                    // The Descope SDK should automatically store these tokens
                    // when we received them from the Web Component
                    // But we need to ensure they're properly set
                    console.log('Ensuring tokens are stored in Descope SDK');
                    
                    // Manually trigger a refresh to ensure tokens are stored
                    if (refreshJwt) {
                        await this.descopeSdk.refresh();
                    }
                } catch (error) {
                    console.error('Failed to store tokens in SDK:', error);
                }
            }
            
            const response = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include', // Include cookies
                body: JSON.stringify({ 
                    sessionToken: sessionJwt,
                    refreshToken: refreshJwt 
                })
            });

            if (response.ok) {
                const data = await response.json();
                
                // For R1 devices, save session to secure storage
                if (this.isR1Device && data.sessionId) {
                    await this.saveSessionToSecureStorage(data.sessionId);
                }
                
                // After successful authentication, verify SDK has the tokens
                if (this.descopeSdk) {
                    console.log('Post-auth SDK state:', {
                        isAuthenticated: this.descopeSdk.isAuthenticated(),
                        hasSessionToken: !!this.descopeSdk.getSessionToken(),
                        hasRefreshToken: !!this.descopeSdk.getRefreshToken()
                    });
                }
                
                this.onAuthSuccess(data.user);
            } else {
                const errorData = await response.json().catch(() => ({ error: 'Authentication failed' }));
                throw new Error(errorData.error || 'Authentication failed');
            }
        } catch (error) {
            console.error('Auth error:', error);
            // More specific error messages
            const errorMessage = error.message || 'Authentication failed. Please try again.';
            this.showLoginError(errorMessage);
        }
    }

    onAuthSuccess(user) {
        this.isAuthenticated = true;
        this.user = user;
        
        console.log('Authentication successful:', {
            userId: user.id,
            hasApiKey: user.hasApiKey,
            isAuthenticated: this.isAuthenticated
        });
        
        // Verify SDK state after auth success
        if (this.descopeSdk) {
            console.log('Descope SDK state after auth:', {
                isAuthenticated: this.descopeSdk.isAuthenticated(),
                hasSessionToken: !!this.descopeSdk.getSessionToken()
            });
        }
        
        this.loginContainer.classList.add('hidden');
        this.mainContainer.classList.remove('hidden');
        
        // Clean up URL parameters after successful authentication
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('t') || urlParams.has('code') || urlParams.has('saml')) {
            // Remove auth parameters from URL without page reload
            const cleanUrl = window.location.pathname;
            window.history.replaceState({}, document.title, cleanUrl);
        }
        
        // For R1 devices, show a brief "Ready" message
        if (this.isR1Device) {
            this.updateStatus('Ready - Press side button to start');
            setTimeout(() => {
                this.updateStatus('Ready');
            }, 2000);
        }
        
        if (!user.hasApiKey) {
            this.showSettings();
            alert('Please configure your OpenAI API key to use voice chat');
        }
    }

    async logout() {
        try {
            // Call backend logout first (handles server-side cleanup)
            const response = await fetch('/api/auth/logout', { 
                method: 'POST',
                credentials: 'include'  // Include cookies in the request
            });
            
            if (!response.ok) {
                console.error('Backend logout failed:', await response.text());
            }
            
            // Clear R1 secure storage
            if (this.isR1Device && window.creationStorage) {
                try {
                    await this.clearSessionFromSecureStorage();
                    console.log('R1: Cleared secure storage');
                } catch (error) {
                    console.error('R1: Failed to clear secure storage:', error);
                }
            }
            
            // Client-side SDK logout for complete cleanup
            if (this.descopeSdk) {
                try {
                    await this.descopeSdk.logout();
                    console.log('Client-side Descope logout successful');
                } catch (error) {
                    console.error('Client-side Descope logout error:', error);
                }
            }
        } catch (error) {
            console.error('Logout error:', error);
        } finally {
            // Always clear local state and redirect to login
            this.isAuthenticated = false;
            this.loginContainer.classList.remove('hidden');
            this.mainContainer.classList.add('hidden');
            
            // Reload to clear any cached state
            window.location.reload();
        }
    }
    
    // R1 Secure Storage Methods
    async saveSessionToSecureStorage(sessionId) {
        if (!window.creationStorage) {
            console.log('R1: CreationStorage API not available');
            return;
        }
        
        try {
            const encoded = btoa(sessionId);
            // Try secure storage first, fall back to plain storage
            if (window.creationStorage.secure) {
                await window.creationStorage.secure.setItem('session_id', encoded);
                console.log('R1: Session saved to secure storage');
            } else if (window.creationStorage.plain) {
                await window.creationStorage.plain.setItem('session_id', encoded);
                console.log('R1: Session saved to plain storage (secure not available)');
            }
        } catch (error) {
            console.error('R1: Failed to save to storage:', error);
        }
    }
    
    async loadSessionFromSecureStorage() {
        if (!window.creationStorage) {
            console.log('R1: CreationStorage API not available');
            return null;
        }
        
        try {
            let encoded = null;
            
            // Try secure storage first
            if (window.creationStorage.secure) {
                encoded = await window.creationStorage.secure.getItem('session_id');
                if (encoded) {
                    console.log('R1: Session loaded from secure storage');
                }
            }
            
            // Fall back to plain storage
            if (!encoded && window.creationStorage.plain) {
                encoded = await window.creationStorage.plain.getItem('session_id');
                if (encoded) {
                    console.log('R1: Session loaded from plain storage');
                }
            }
            
            if (encoded) {
                return atob(encoded);
            }
        } catch (error) {
            console.error('R1: Failed to load from storage:', error);
        }
        return null;
    }
    
    async clearSessionFromSecureStorage() {
        if (!window.creationStorage) {
            return;
        }
        
        try {
            if (window.creationStorage.secure) {
                await window.creationStorage.secure.removeItem('session_id');
            }
            if (window.creationStorage.plain) {
                await window.creationStorage.plain.removeItem('session_id');
            }
            console.log('R1: Cleared session from storage');
        } catch (error) {
            console.error('R1: Failed to clear storage:', error);
        }
    }
    
    async handleSessionExpired() {
        console.log('Session expired, clearing stored data and showing login');
        this.isAuthenticated = false;
        this.agentConfig = null;
        
        // Clear R1 secure storage if available
        if (this.isR1Device && window.creationStorage) {
            try {
                await this.clearSessionFromSecureStorage();
            } catch (error) {
                console.error('R1: Failed to clear storage on session expiry:', error);
            }
        }
        
        // Clear any Descope tokens if SDK is available
        if (this.descopeSdk) {
            try {
                await this.descopeSdk.logout();
            } catch (error) {
                console.error('Failed to clear Descope tokens:', error);
            }
        }
        
        this.loginContainer.classList.remove('hidden');
        this.mainContainer.classList.add('hidden');
        this.showLoginError('Your session has expired. Please sign in again.');
    }

    showSettings() {
        this.settingsModal.classList.remove('hidden');
        this.loadCurrentSettings();
    }

    async loadCurrentSettings() {
        try {
            const response = await fetch('/api/user/profile', {
                credentials: 'include'  // Include cookies
            });
            if (response.ok) {
                const user = await response.json();
                if (user.hasApiKey) {
                    document.getElementById('api-key').placeholder = 'API key configured';
                }
                if (user.mcpUrl) {
                    document.getElementById('mcp-url').value = user.mcpUrl;
                }
            }
            
            // Load agent config for custom prompt (with cache-busting)
            const configResponse = await fetch(`/api/config/agent?t=${Date.now()}`, {
                credentials: 'include',
                cache: 'no-store'
            });
            if (configResponse.ok) {
                const config = await configResponse.json();
                if (config.customPrompt) {
                    document.getElementById('custom-prompt').value = config.customPrompt;
                }
            }
        } catch (error) {
            console.error('Failed to load settings:', error);
        }
    }

    async saveSettings() {
        const apiKey = document.getElementById('api-key').value;
        const mcpUrl = document.getElementById('mcp-url').value;
        const customPrompt = document.getElementById('custom-prompt').value;
        
        try {
            if (apiKey && !apiKey.startsWith('API key configured')) {
                await fetch('/api/user/api-key', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ apiKey })
                });
            }
            
            if (mcpUrl !== undefined) {
                await fetch('/api/user/mcp-url', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ mcpUrl })
                });
            }
            
            if (customPrompt !== undefined) {
                await fetch('/api/user/prompt', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ prompt: customPrompt })
                });
            }
            
            this.settingsModal.classList.add('hidden');
            this.updateStatus('Settings saved');
        } catch (error) {
            console.error('Failed to save settings:', error);
            alert('Failed to save settings');
        }
    }

    async toggleRecording() {
        console.log(`toggleRecording called. isRecording: ${this.isRecording}, isStartingRecording: ${this.isStartingRecording}`);
        
        // Prevent toggle if we're in the middle of starting/stopping
        if (this.isStartingRecording || this.isStoppingRecording) {
            console.log('Recording state is changing, ignoring toggle');
            return;
        }
        
        if (this.isRecording) {
            this.stopRecording();
        } else {
            await this.startRecording();
        }
    }

    async startRecording() {
        // Prevent multiple simultaneous recording attempts
        if (this.isStartingRecording) {
            console.log('Already starting recording, ignoring duplicate call');
            return;
        }
        
        // If we're already recording or have an active connection, stop it first
        if (this.isRecording || this.peerConnection) {
            console.log('Existing connection detected, cleaning up first');
            this.stopRecording();
            // Wait a bit for cleanup to complete
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        
        this.isStartingRecording = true;
        console.log('Starting new recording session');
        
        try {
            this.updateStatus('Connecting...');
            
            // Fetch agent configuration first
            await this.loadAgentConfig();
            
            // Check if we're still authenticated
            if (!this.agentConfig) {
                throw new Error('Not authenticated. Please log in again.');
            }
            
            // Get ephemeral token from our backend
            const tokenResponse = await fetch('/api/session/token', {
                method: 'POST',
                credentials: 'include'
            });
            
            if (!tokenResponse.ok) {
                if (tokenResponse.status === 401) {
                    // Clear authentication state and handle session expiry
                    this.isAuthenticated = false;
                    await this.handleSessionExpired();
                    throw new Error('Session expired. Please log in again.');
                }
                const error = await tokenResponse.json();
                throw new Error(error.error || 'Failed to get session token');
            }
            
            const { token } = await tokenResponse.json();
            
            // Create a peer connection
            const pc = new RTCPeerConnection();
            
            // Add connection state monitoring
            pc.onconnectionstatechange = () => {
                console.log('Connection state:', pc.connectionState);
                if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
                    console.error('Peer connection failed or disconnected');
                    this.updateStatus('Connection lost');
                    this.stopRecording();
                }
            };
            
            pc.oniceconnectionstatechange = () => {
                console.log('ICE connection state:', pc.iceConnectionState);
                if (pc.iceConnectionState === 'failed') {
                    console.error('ICE connection failed');
                    this.stopRecording();
                }
            };
            
            // Set up to play remote audio from the model
            this.audioElement = document.createElement('audio');
            this.audioElement.autoplay = true;
            this.audioElement.volume = this.currentVolume; // Apply current volume setting
            pc.ontrack = (e) => {
                console.log('Received remote audio track');
                this.audioElement.srcObject = e.streams[0];
            };
            
            // Add local audio track for microphone input
            this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            pc.addTrack(this.mediaStream.getTracks()[0]);
            
            // Set up data channel for sending and receiving events
            const dc = pc.createDataChannel('oai-events');
            this.dataChannel = dc;
            
            dc.onopen = () => {
                console.log('Data channel opened');
                // Wait for session.created event before sending config
                this.isRecording = true;
                this.voiceBtn.classList.add('recording');
                this.updateStatus('Listening...');
            };
            
            dc.onmessage = (e) => {
                const event = JSON.parse(e.data);
                this.handleRealtimeEvent(event);
            };
            
            dc.onerror = (error) => {
                console.error('Data channel error:', error);
                this.updateStatus('Connection error');
                this.stopRecording();
            };
            
            dc.onclose = () => {
                console.log('Data channel closed');
                if (this.isRecording && !this.isStoppingRecording) {
                    // Unexpected close, clean up
                    this.stopRecording();
                }
            };
            
            // Start the session using the Session Description Protocol (SDP)
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            
            const baseUrl = 'https://api.openai.com/v1/realtime/calls';
            const model = 'gpt-realtime';
            const sdpResponse = await fetch(`${baseUrl}?model=${model}`, {
                method: 'POST',
                body: offer.sdp,
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/sdp'
                }
            });
            
            if (!sdpResponse.ok) {
                throw new Error('Failed to establish WebRTC connection');
            }
            
            const sdp = await sdpResponse.text();
            const answer = { type: 'answer', sdp };
            await pc.setRemoteDescription(answer);
            
            this.peerConnection = pc;
            
        } catch (error) {
            console.error('Failed to start recording:', error);
            this.updateStatus('Error: ' + error.message);
            
            // Handle specific error cases
            if (error.message.includes('Not authenticated') || error.message.includes('Session expired')) {
                alert(error.message);
                // Reload page to trigger re-authentication
                setTimeout(() => {
                    window.location.reload();
                }, 1500);
            } else if (error.message.includes('No API key configured')) {
                // If it's an API key error, show settings
                this.showSettings();
            } else {
                alert(error.message || 'Failed to start voice chat');
            }
            
            // Clean up on error
            if (this.mediaStream) {
                this.mediaStream.getTracks().forEach(track => track.stop());
                this.mediaStream = null;
            }
            if (this.peerConnection) {
                this.peerConnection.close();
                this.peerConnection = null;
            }
            this.isRecording = false;
            this.voiceBtn.classList.remove('recording');
        } finally {
            this.isStartingRecording = false;
        }
    }

    stopRecording() {
        // Prevent multiple simultaneous stop attempts
        if (this.isStoppingRecording) {
            console.log('Already stopping recording, ignoring duplicate call');
            return;
        }
        
        this.isStoppingRecording = true;
        console.log('Stopping recording session');
        
        try {
            // Close data channel first to stop sending/receiving messages
            if (this.dataChannel) {
                console.log('Closing data channel');
                this.dataChannel.close();
                this.dataChannel = null;
            }
            
            // Stop all media tracks
            if (this.mediaStream) {
                console.log('Stopping media stream tracks');
                this.mediaStream.getTracks().forEach(track => {
                    track.stop();
                });
                this.mediaStream = null;
            }
            
            // Close peer connection
            if (this.peerConnection) {
                console.log('Closing peer connection');
                // Stop all senders
                this.peerConnection.getSenders().forEach((sender) => {
                    if (sender.track) {
                        sender.track.stop();
                    }
                });
                
                // Close the connection
                this.peerConnection.close();
                this.peerConnection = null;
            }
            
            // Clean up audio element
            if (this.audioElement) {
                console.log('Cleaning up audio element');
                this.audioElement.pause();
                this.audioElement.srcObject = null;
                this.audioElement = null;
            }
            
            this.isRecording = false;
            this.voiceBtn.classList.remove('recording');
            this.updateStatus('Ready');
            console.log('Recording stopped successfully');
        } finally {
            this.isStoppingRecording = false;
        }
    }


    sendSessionConfig() {
        if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
            console.error('Data channel not open');
            return;
        }
        
        // Use configuration from server or defaults
        const config = this.agentConfig || {};
        
        // Build tools array
        const tools = [];
        
        // Add showUser function tool
        tools.push({
            type: 'function',
            name: 'showUser',
            description: 'Display HTML content in a 240x282px modal. ALWAYS start with the template: <div style="width:100%;height:100%;display:flex;flex-direction:column;font-family:system-ui;padding:0;margin:0;box-sizing:border-box;">YOUR_CONTENT_HERE</div>. Use percentages, em, rem, or flex properties for sizing. Never use px values. Content area is exactly 220x262px with 10px padding.',
            parameters: {
                type: 'object',
                properties: {
                    html: {
                        type: 'string',
                        description: 'HTML to display. Must start with the template wrapper. Use "" to close modal.'
                    }
                },
                required: ['html']
            }
        });
        
        // Add MCP tools if URL is provided
        if (config.mcpUrl) {
            tools.push({
                type: 'mcp',
                server_label: 'user_mcp_server',
                server_url: config.mcpUrl,
                require_approval: 'never'
            });
        }
        
        // Send tools configuration
        if (tools.length > 0) {
            const toolsUpdate = {
                type: 'session.update',
                session: {
                    type: 'realtime',
                    tools: tools,
                    tool_choice: 'auto'
                }
            };
            
            console.log('Sending tools configuration:', tools);
            this.dataChannel.send(JSON.stringify(toolsUpdate));
        }
        
        // Send instructions via response.create instead of session.update
        // This follows the pattern from OpenAI Realtime Console
        if (config.systemPrompt) {
            const enhancedPrompt = config.systemPrompt + `

You have access to a showUser function that displays HTML in a 240x282px modal (content area: 220x262px with 10px padding).

IMPORTANT - ALWAYS use this exact template structure:
<div style="width:100%;height:100%;display:flex;flex-direction:column;font-family:system-ui;padding:0;margin:0;box-sizing:border-box;">
  <div style="flex:1;overflow:auto;">
    <!-- Your content here -->
  </div>
</div>

Styling Rules:
- NEVER use px units (except for border-radius: 4px, 8px)
- Use %,em,rem,vh,vw for sizes
- Use flex layout for responsive design
- Keep text readable: min font-size 0.75rem
- Use system colors: #000, #333, #666, #999, #ccc, #fff
- Content must fit in 220x262px area

Good example:
showUser({"html": "<div style='width:100%;height:100%;display:flex;flex-direction:column;font-family:system-ui;padding:0;margin:0;'><h2 style='font-size:1.2rem;margin:0 0 0.5rem 0'>Title</h2><div style='flex:1;overflow:auto'><p style='font-size:0.9rem;line-height:1.4'>Content here...</p></div></div>"})

To close: showUser({"html": ""})`;
            
            setTimeout(() => {
                const responseCreate = {
                    type: 'response.create',
                    response: {
                        instructions: enhancedPrompt
                    }
                };
                this.dataChannel.send(JSON.stringify(responseCreate));
            }, 100); // Small delay to ensure tools are registered first
        }
    }

    handleRealtimeEvent(event) {
        switch (event.type) {
            case 'session.created':
                console.log('Session created:', event);
                // Send session configuration after session is created
                this.sendSessionConfig();
                // Show R1-specific hint if on R1 device
                if (this.isR1Device) {
                    this.updateStatus('Use PTT to talk, scroll for volume');
                    setTimeout(() => {
                        this.updateStatus('Listening...');
                    }, 2000);
                }
                break;
                
            case 'session.updated':
                console.log('Session updated:', event);
                break;
                
            case 'conversation.item.created':
                if (event.item && event.item.role === 'assistant' && event.item.content) {
                    const text = event.item.content.find(c => c.type === 'text')?.text;
                    if (text) {
                        this.addMessage('assistant', text);
                    }
                }
                break;
                
            case 'conversation.item.input_audio_transcription.completed':
                if (event.transcript) {
                    this.addMessage('user', event.transcript);
                }
                break;
                
            case 'response.audio.delta':
                // Audio is handled via the audio track, not data channel
                break;
                
            case 'response.text.delta':
                // Handle streaming text if needed
                break;
                
            case 'response.function_call_arguments.done':
                // Handle function call completion
                if (event.name === 'showUser') {
                    try {
                        const args = JSON.parse(event.arguments);
                        this.showAgentDisplay(args.html);
                        
                        // Send function output back to confirm execution
                        const outputEvent = {
                            type: 'conversation.item.create',
                            item: {
                                type: 'function_call_output',
                                call_id: event.call_id,
                                output: JSON.stringify({ success: true })
                            }
                        };
                        this.dataChannel.send(JSON.stringify(outputEvent));
                    } catch (error) {
                        console.error('Error handling showUser function:', error);
                    }
                }
                break;
                
            case 'error':
                console.error('OpenAI error:', event.error);
                this.updateStatus('Error: ' + (event.error?.message || 'Unknown error'));
                break;
                
            default:
                console.log('Realtime event:', event.type, event);
        }
    }
    
    showAgentDisplay(html) {
        if (!html || html.trim() === '') {
            this.hideAgentDisplay();
            return;
        }
        
        // Set the HTML content
        this.agentDisplayContent.innerHTML = html;
        
        // Show the modal
        this.agentDisplayModal.classList.remove('hidden');
        
        console.log('Showing agent display with content');
    }
    
    hideAgentDisplay() {
        this.agentDisplayModal.classList.add('hidden');
        this.agentDisplayContent.innerHTML = '';
        console.log('Hiding agent display');
    }
    
    toggleDropdown(type) {
        const dropdown = type === 'r1' ? this.r1Dropdown : this.desktopDropdown;
        const otherDropdown = type === 'r1' ? this.desktopDropdown : this.r1Dropdown;
        
        // Close other dropdown
        otherDropdown?.classList.add('hidden');
        
        // Toggle current dropdown
        dropdown?.classList.toggle('hidden');
    }
    
    closeDropdowns() {
        this.r1Dropdown?.classList.add('hidden');
        this.desktopDropdown?.classList.add('hidden');
    }

    addMessage(role, text) {
        // Messages removed - no longer displaying conversation
        console.log(`${role}: ${text}`);
    }

    updateStatus(status) {
        if (this.statusEl) {
            this.statusEl.textContent = status;
        }
    }


    getCookie(name) {
        const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
        return match ? match[2] : null;
    }

    async getDescopeProjectId() {
        try {
            const response = await fetch('/api/config/descope');
            if (response.ok) {
                const data = await response.json();
                return data.projectId;
            }
        } catch (error) {
            console.error('Failed to get Descope config:', error);
        }
        return null;
    }
    
    async loadAgentConfig() {
        try {
            console.log('Loading agent configuration...');
            console.log('Current auth state:', {
                isAuthenticated: this.isAuthenticated,
                hasDescopeSdk: !!this.descopeSdk,
                sdkAuthenticated: this.descopeSdk?.isAuthenticated()
            });
            
            // Add cache-busting to ensure we always get fresh config
            const response = await fetch(`/api/config/agent?t=${Date.now()}`, {
                method: 'GET',
                credentials: 'include',  // CRITICAL: Include cookies in the request
                headers: {
                    'Content-Type': 'application/json',
                    'Cache-Control': 'no-cache',
                    'Pragma': 'no-cache'
                },
                cache: 'no-store' // Force no caching
            });
            
            console.log('Agent config response status:', response.status);
            
            if (!response.ok) {
                if (response.status === 401) {
                    console.error('Not authenticated when loading agent config');
                    console.error('This usually means the session cookie is missing or invalid');
                    this.isAuthenticated = false;
                    this.agentConfig = null;
                    
                    // Try to check if we have valid tokens in SDK and re-authenticate
                    if (this.descopeSdk && this.descopeSdk.isAuthenticated()) {
                        console.log('SDK has valid tokens, attempting to re-authenticate...');
                        const sessionToken = this.descopeSdk.getSessionToken();
                        const refreshToken = this.descopeSdk.getRefreshToken();
                        
                        if (sessionToken) {
                            // Try to re-establish session with backend
                            const reAuthResponse = await fetch('/api/auth/login', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                credentials: 'include',
                                body: JSON.stringify({ 
                                    sessionToken: sessionToken,
                                    refreshToken: refreshToken 
                                })
                            });
                            
                            if (reAuthResponse.ok) {
                                console.log('Re-authentication successful, retrying agent config...');
                                // Retry loading agent config with cache-busting
                                const retryResponse = await fetch(`/api/config/agent?t=${Date.now()}`, {
                                    method: 'GET',
                                    credentials: 'include',
                                    headers: { 
                                        'Content-Type': 'application/json',
                                        'Cache-Control': 'no-cache'
                                    },
                                    cache: 'no-store'
                                });
                                
                                if (retryResponse.ok) {
                                    this.agentConfig = await retryResponse.json();
                                    this.isAuthenticated = true;
                                    console.log('Agent config loaded after re-auth');
                                    return;
                                }
                            }
                        }
                    }
                    
                    return;
                }
                throw new Error(`Failed to load config: ${response.status}`);
            }
            
            this.agentConfig = await response.json();
            this.isAuthenticated = true; // Mark as authenticated when config loads successfully
            console.log('Loaded agent configuration successfully');
            
            // Ensure we have required configuration
            if (!this.agentConfig.systemPrompt) {
                console.warn('No system prompt in agent configuration');
            }
        } catch (error) {
            console.error('Failed to load agent config:', error);
            this.agentConfig = null;
            this.isAuthenticated = false;
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const assistant = new VoiceAssistant();
    
    // Expose to window for debugging
    window.voiceAssistant = assistant;
    
    // Also try to initialize R1 hardware after a longer delay as fallback
    setTimeout(() => {
        if (!assistant.r1HardwareInitialized) {
            console.log('Attempting fallback R1 hardware initialization...');
            assistant.initializeR1Hardware();
        }
    }, 500);
});
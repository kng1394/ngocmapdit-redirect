const CONFIG = {
    DOMAIN: 'ngocmapdit.cv',
    // Google OAuth "Web application" client; authorized JavaScript origin https://ngocmapdit.cv. Not a secret.
    CLIENT_ID: '172132159855-2gjsnak357l0fqklget1q0ooc4psg0uu.apps.googleusercontent.com',
    ACCOUNT: 'nlak.1310@gmail.com', // ImprovMX forwards every *@ngocmapdit.cv here (sign-in hint only)
    SCOPE: 'https://www.googleapis.com/auth/gmail.readonly',
    MAX_RESULTS: 25,
    HISTORY_MAX: 100,
    KEYS: {
        TOKEN: 'nm_token',          // sessionStorage: { t, exp }
        CURRENT: 'nm_current',
        HISTORY: 'nm_history',
        AUTO_REFRESH: 'nm_auto_refresh',
        INTERVAL: 'nm_refresh_interval'
    }
};

Object.freeze(CONFIG);

export default CONFIG;

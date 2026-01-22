require('dotenv').config();
const express = require('express');
const axios = require('axios');
const qrcode = require('qrcode');
const open = require('open');
const https = require('https');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 4000;

// Configuration depuis les variables d'environnement
const KEYCLOAK_INTERNAL_URL = process.env.KEYCLOAK_INTERNAL_URL || process.env.KEYCLOAK_URL || 'http://localhost:8080';
const KEYCLOAK_PUBLIC_URL = process.env.KEYCLOAK_URL || 'http://localhost:8080';
const WEBAPP_URL = process.env.WEBAPP_URL || 'https://localhost:3000';
const REALM = process.env.KEYCLOAK_REALM || 'projetcis';
const CLIENT_ID = process.env.CLIENT_ID || 'devicecis';

// Variables pour stocker l'etat du device flow
let deviceFlowState = null;
let accessToken = null;
let refreshToken = null;
let pollIntervalId = null;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Trust proxy (pour GCP derriere Caddy)
app.set('trust proxy', 1);

// Page principale - passer WEBAPP_URL a la vue
app.get('/', async (req, res) => {
    res.render('device-home', {
        deviceFlowState,
        accessToken,
        keycloakUrl: KEYCLOAK_PUBLIC_URL,
        webappUrl: WEBAPP_URL
    });
});

// Initier le Device Flow
app.post('/start-device-flow', async (req, res) => {
    try {
        console.log('[Device Flow] Demarrage...');
        console.log('[Device Flow] Keycloak Internal:', KEYCLOAK_INTERNAL_URL);
        console.log('[Device Flow] Webapp URL:', WEBAPP_URL);

        const deviceEndpoint = `${KEYCLOAK_INTERNAL_URL}/realms/${REALM}/protocol/openid-connect/auth/device`;

        const response = await axios.post(deviceEndpoint,
            new URLSearchParams({
                client_id: CLIENT_ID,
                scope: 'openid profile email'
            }),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        // Adapter les URLs de verification pour utiliser l'URL publique
        let verificationUri = response.data.verification_uri;
        let verificationUriComplete = response.data.verification_uri_complete;

        // Remplacer l'URL interne par l'URL publique si necessaire
        if (verificationUri && verificationUri.includes('keycloak:8080')) {
            verificationUri = verificationUri.replace('http://keycloak:8080', KEYCLOAK_PUBLIC_URL);
        }
        if (verificationUriComplete && verificationUriComplete.includes('keycloak:8080')) {
            verificationUriComplete = verificationUriComplete.replace('http://keycloak:8080', KEYCLOAK_PUBLIC_URL);
        }

        deviceFlowState = {
            device_code: response.data.device_code,
            user_code: response.data.user_code,
            verification_uri: verificationUri,
            verification_uri_complete: verificationUriComplete,
            expires_in: response.data.expires_in,
            interval: response.data.interval || 5,
            started_at: Date.now()
        };

        // URL d'activation via webapp (utilise la variable d'environnement)
        const webappActivationUrl = `${WEBAPP_URL}/activate?code=${deviceFlowState.user_code}`;
        deviceFlowState.webapp_activation_url = webappActivationUrl;

        console.log('[Device Flow] Initie avec succes');
        console.log('[Device Flow] Code utilisateur:', deviceFlowState.user_code);
        console.log('[Device Flow] URL webapp:', webappActivationUrl);

        // Demarrer le polling automatique
        startPolling();

        res.json({
            success: true,
            data: {
                user_code: deviceFlowState.user_code,
                verification_uri: deviceFlowState.verification_uri,
                verification_uri_complete: deviceFlowState.verification_uri_complete,
                webapp_activation_url: webappActivationUrl,
                webapp_url: WEBAPP_URL,
                expires_in: deviceFlowState.expires_in
            }
        });

    } catch (error) {
        console.error('[Device Flow] Erreur:', error.response?.data || error.message);
        res.status(500).json({
            success: false,
            error: error.response?.data || error.message
        });
    }
});

// Fonction de polling pour verifier l'autorisation
async function startPolling() {
    if (!deviceFlowState) return;

    if (pollIntervalId) {
        clearInterval(pollIntervalId);
    }

    const tokenEndpoint = `${KEYCLOAK_INTERNAL_URL}/realms/${REALM}/protocol/openid-connect/token`;
    const interval = deviceFlowState.interval * 1000;

    console.log('[Polling] Demarrage avec intervalle de', interval / 1000, 'secondes');

    pollIntervalId = setInterval(async () => {
        if (!deviceFlowState) {
            clearInterval(pollIntervalId);
            pollIntervalId = null;
            return;
        }

        try {
            console.log('[Polling] Verification de l\'autorisation...');

            const response = await axios.post(tokenEndpoint,
                new URLSearchParams({
                    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                    device_code: deviceFlowState.device_code,
                    client_id: CLIENT_ID
                }),
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded'
                    }
                }
            );

            // Autorisation reussie
            accessToken = response.data.access_token;
            refreshToken = response.data.refresh_token;
            console.log('[Auth] Autorisation accordee - Token obtenu');

            // Recuperer les infos utilisateur
            const userInfo = await getUserInfo(accessToken);
            if (userInfo) {
                console.log('[User] Utilisateur connecte:', userInfo.email || userInfo.preferred_username);
            }

            clearInterval(pollIntervalId);
            pollIntervalId = null;
            deviceFlowState = null;

        } catch (error) {
            const errorCode = error.response?.data?.error;

            if (errorCode === 'authorization_pending') {
                console.log('[Polling] En attente d\'autorisation...');
            } else if (errorCode === 'slow_down') {
                console.log('[Polling] Ralentissement demande');
            } else if (errorCode === 'expired_token') {
                console.log('[Polling] Code expire');
                clearInterval(pollIntervalId);
                pollIntervalId = null;
                deviceFlowState = null;
            } else if (errorCode === 'access_denied') {
                console.log('[Polling] Acces refuse');
                clearInterval(pollIntervalId);
                pollIntervalId = null;
                deviceFlowState = null;
            }
        }
    }, interval);

    // Timeout
    const expiresIn = (deviceFlowState.expires_in || 600) * 1000;
    setTimeout(() => {
        if (pollIntervalId) {
            clearInterval(pollIntervalId);
            pollIntervalId = null;
            deviceFlowState = null;
            console.log('[Polling] Timeout');
        }
    }, expiresIn);
}

// Recuperer les informations utilisateur
async function getUserInfo(token) {
    try {
        const userInfoEndpoint = `${KEYCLOAK_INTERNAL_URL}/realms/${REALM}/protocol/openid-connect/userinfo`;
        const response = await axios.get(userInfoEndpoint, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });
        return response.data;
    } catch (error) {
        console.error('[UserInfo] Erreur:', error.message);
        return null;
    }
}

// Status endpoint
app.get('/status', async (req, res) => {
    if (accessToken) {
        const userInfo = await getUserInfo(accessToken);
        res.json({
            authenticated: true,
            pending: false,
            user: userInfo
        });
    } else if (deviceFlowState) {
        res.json({
            authenticated: false,
            pending: true,
            user_code: deviceFlowState.user_code,
            verification_uri: deviceFlowState.verification_uri,
            webapp_activation_url: deviceFlowState.webapp_activation_url,
            webapp_url: WEBAPP_URL
        });
    } else {
        res.json({
            authenticated: false,
            pending: false
        });
    }
});

// Deconnexion avec revocation du token
app.post('/logout', async (req, res) => {
    console.log('[Logout] Deconnexion demandee');

    if (refreshToken) {
        try {
            const revokeEndpoint = `${KEYCLOAK_INTERNAL_URL}/realms/${REALM}/protocol/openid-connect/revoke`;
            await axios.post(revokeEndpoint,
                new URLSearchParams({
                    client_id: CLIENT_ID,
                    token: refreshToken,
                    token_type_hint: 'refresh_token'
                }),
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded'
                    }
                }
            );
            console.log('[Logout] Token revoque');
        } catch (revokeError) {
            console.error('[Logout] Erreur revocation:', revokeError.message);
        }
    }

    accessToken = null;
    refreshToken = null;
    deviceFlowState = null;

    if (pollIntervalId) {
        clearInterval(pollIntervalId);
        pollIntervalId = null;
    }

    res.json({ success: true });
});

// Ouvrir le navigateur automatiquement
app.post('/open-browser', async (req, res) => {
    if (deviceFlowState?.webapp_activation_url) {
        await open(deviceFlowState.webapp_activation_url);
        res.json({ success: true });
    } else {
        res.status(400).json({ success: false, error: 'Aucun flow en cours' });
    }
});

// Health check
app.get('/health', (req, res) => {
    res.json({
        status: 'OK',
        service: 'device-app',
        timestamp: new Date().toISOString()
    });
});

// Demarrage du serveur
const certPath = path.join(__dirname, 'certs', 'localhost+2-key.pem');
const certExists = fs.existsSync(certPath);

function startHttpServer() {
    app.listen(PORT, '0.0.0.0', () => {
        console.log('');
        console.log('==============================================');
        console.log('  Device App HTTP demarree');
        console.log('==============================================');
        console.log('  Port:', PORT);
        console.log('  Webapp URL:', WEBAPP_URL);
        console.log('  Keycloak Public:', KEYCLOAK_PUBLIC_URL);
        console.log('  Keycloak Internal:', KEYCLOAK_INTERNAL_URL);
        console.log('  Realm:', REALM);
        console.log('  Client ID:', CLIENT_ID);
        console.log('==============================================');
    });
}

if (certExists) {
    try {
        const httpsOptions = {
            key: fs.readFileSync(path.join(__dirname, 'certs', 'localhost+2-key.pem')),
            cert: fs.readFileSync(path.join(__dirname, 'certs', 'localhost+2.pem'))
        };

        https.createServer(httpsOptions, app).listen(PORT, '0.0.0.0', () => {
            console.log('  Device App HTTPS demarree');
            console.log('  Port:', PORT);
            console.log('  Webapp URL:', WEBAPP_URL);
            console.log('  Keycloak Public:', KEYCLOAK_PUBLIC_URL);
            console.log('  Keycloak Internal:', KEYCLOAK_INTERNAL_URL);
            console.log('  Realm:', REALM);
            console.log('  Client ID:', CLIENT_ID);
        });
    } catch (error) {
        console.error('[Server] Erreur HTTPS:', error.message);
        startHttpServer();
    }
} else {
    startHttpServer();
}

// Gestion des signaux
process.on('SIGTERM', () => {
    if (pollIntervalId) clearInterval(pollIntervalId);
    process.exit(0);
});

process.on('SIGINT', () => {
    if (pollIntervalId) clearInterval(pollIntervalId);
    process.exit(0);
});
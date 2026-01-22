const express = require('express');
const { generators } = require('openid-client');
const { requireAuth } = require('../middleware/auth');
const router = express.Router();

// Helper pour obtenir l'URL de base de l'app
function getAppUrl() {
    return process.env.APP_URL || `https://localhost:${process.env.PORT || 3000}`;
}

// Helper pour obtenir l'URL publique de Keycloak
function getKeycloakPublicUrl() {
    return process.env.KEYCLOAK_URL || 'http://localhost:8080';
}

/**
 * GET /login
 * Initie le flux d'authentification OpenID Connect
 */
router.get('/login', (req, res) => {
    const keycloakClient = req.app.locals.keycloakClient;

    const codeVerifier = generators.codeVerifier();
    const codeChallenge = generators.codeChallenge(codeVerifier);
    const state = generators.state();

    // Sauvegarde des valeurs PKCE pour la verification
    req.session.codeVerifier = codeVerifier;
    req.session.state = state;

    const authUrl = keycloakClient.authorizationUrl({
        scope: 'openid profile email',
        state: state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256'
    });

    console.log('[Auth] Redirection vers Keycloak pour authentification');
    console.log('[Auth] URL:', authUrl);
    res.redirect(authUrl);
});

/**
 * GET /register
 * Initie le flux d'inscription
 */
router.get('/register', (req, res) => {
    const codeVerifier = generators.codeVerifier();
    const codeChallenge = generators.codeChallenge(codeVerifier);
    const state = generators.state();

    req.session.codeVerifier = codeVerifier;
    req.session.state = state;

    // Utiliser les variables d'environnement
    const keycloakUrl = getKeycloakPublicUrl();
    const realm = process.env.REALM || 'projetcis';
    const clientId = process.env.CLIENT_ID || 'webapp';
    const redirectUri = process.env.REDIRECT_URI || `${getAppUrl()}/auth/callback`;

    const registerUrl = `${keycloakUrl}/realms/${realm}/protocol/openid-connect/registrations` +
        `?client_id=${encodeURIComponent(clientId)}` +
        `&response_type=code` +
        `&scope=${encodeURIComponent('openid profile email')}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&state=${state}` +
        `&code_challenge=${codeChallenge}` +
        `&code_challenge_method=S256`;

    console.log('[Auth] Redirection vers la page d\'inscription Keycloak');
    console.log('[Auth] URL:', registerUrl);
    res.redirect(registerUrl);
});

/**
 * GET /auth/callback
 * Callback OAuth2 - Reception du code d'autorisation
 */
router.get('/auth/callback', async (req, res) => {
    const keycloakClient = req.app.locals.keycloakClient;

    try {
        const params = keycloakClient.callbackParams(req);

        // Verification du state (protection CSRF)
        if (params.state !== req.session.state) {
            throw new Error('State mismatch - Possible CSRF attack');
        }

        console.log('[Auth] Code d\'autorisation recu');

        // Echange du code contre les tokens
        const redirectUri = process.env.REDIRECT_URI || `${getAppUrl()}/auth/callback`;
        const tokenSet = await keycloakClient.callback(
            redirectUri,
            params,
            {
                code_verifier: req.session.codeVerifier,
                state: req.session.state
            }
        );

        console.log('[Auth] Tokens obtenus:', {
            access_token: tokenSet.access_token ? 'OK' : 'MANQUANT',
            id_token: tokenSet.id_token ? 'OK' : 'MANQUANT',
            refresh_token: tokenSet.refresh_token ? 'OK' : 'MANQUANT'
        });

        // Recuperation des informations utilisateur
        const userinfo = await keycloakClient.userinfo(tokenSet.access_token);

        // Sauvegarde en session
        req.session.tokenSet = tokenSet;
        req.session.userinfo = userinfo;

        // Nettoyage des variables temporaires
        delete req.session.codeVerifier;
        delete req.session.state;

        console.log('[Auth] Utilisateur authentifie:', userinfo.preferred_username);
        res.redirect('/profile');
    } catch (error) {
        console.error('[Auth] Erreur lors du callback:', error);
        res.render('pages/error', {
            title: 'Erreur d\'authentification',
            message: `Une erreur est survenue lors de l'authentification: ${error.message}`
        });
    }
});

/**
 * GET /logout
 * Deconnexion de l'utilisateur
 */
router.get('/logout', (req, res) => {
    const keycloakClient = req.app.locals.keycloakClient;
    const tokenSet = req.session.tokenSet;
    const appUrl = getAppUrl();

    req.session.destroy((err) => {
        if (err) {
            console.error('[Auth] Erreur lors de la destruction de session:', err);
        }

        // Redirection vers le endpoint de logout Keycloak
        const logoutUrl = keycloakClient.endSessionUrl({
            id_token_hint: tokenSet?.id_token,
            post_logout_redirect_uri: `${appUrl}/`
        });

        console.log('[Auth] Deconnexion et redirection vers:', logoutUrl);
        res.redirect(logoutUrl);
    });
});

/**
 * POST /auth/revoke
 * Revocation manuelle des tokens (API endpoint)
 */
router.post('/auth/revoke', requireAuth, async (req, res) => {
    const keycloakClient = req.app.locals.keycloakClient;
    const tokenSet = req.session.tokenSet;

    try {
        console.log('[Auth] Revocation du token d\'acces...');

        // Revoquer l'access_token
        await keycloakClient.revoke(tokenSet.access_token, 'access_token');

        console.log('[Auth] Access token revoque');

        // Detruire la session locale
        req.session.destroy();

        res.json({
            success: true,
            message: 'Access token revoque avec succes'
        });
    } catch (error) {
        console.error('[Auth] Erreur lors de la revocation des tokens:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

/**
 * GET /auth/revoke-and-logout
 * Revocation + deconnexion complete
 */
router.get('/auth/revoke-and-logout', requireAuth, async (req, res) => {
    const keycloakClient = req.app.locals.keycloakClient;
    const tokenSet = req.session.tokenSet;
    const appUrl = getAppUrl();

    try {
        console.log('[Auth] Revocation des tokens avant deconnexion...');

        // Revoquer les tokens
        if (tokenSet.access_token) {
            await keycloakClient.revoke(tokenSet.access_token, 'access_token');
        }
        if (tokenSet.refresh_token) {
            await keycloakClient.revoke(tokenSet.refresh_token, 'refresh_token');
        }

        console.log('[Auth] Tokens revoques');

        // Detruire la session
        req.session.destroy((err) => {
            if (err) {
                console.error('[Auth] Erreur lors de la destruction de session:', err);
            }

            // Redirection vers Keycloak logout
            const logoutUrl = keycloakClient.endSessionUrl({
                id_token_hint: tokenSet?.id_token,
                post_logout_redirect_uri: `${appUrl}/`
            });

            console.log('[Auth] Deconnexion complete');
            res.redirect(logoutUrl);
        });
    } catch (error) {
        console.error('[Auth] Erreur lors de la revocation:', error);
        // Meme en cas d'erreur, on deconnecte quand meme
        req.session.destroy();
        res.redirect('/');
    }
});

module.exports = router;
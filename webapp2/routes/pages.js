const express = require('express');
const { requireAuth, refreshTokenIfNeeded } = require('../middleware/auth');
const router = express.Router();

/**
 * GET /
 * Page d'accueil
 */
router.get('/', (req, res) => {
    res.render('pages/home', {
        title: 'Accueil - Projet CIS'
    });
});

/**
 * GET /profile
 * Page de profil utilisateur (protégée)
 * Le refresh token sera automatiquement vérifié et renouvelé si nécessaire
 */
router.get('/profile', refreshTokenIfNeeded, requireAuth, (req, res) => {
    const userinfo = req.session.userinfo;
    const tokenSet = req.session.tokenSet;

    // Calcul du temps restant avant expiration
    const expiresIn = tokenSet.expires_at - Math.floor(Date.now() / 1000);
    const isExpired = expiresIn <= 0;

    res.render('pages/profile', {
        title: 'Mon Profil',
        userinfo,
        tokenSet,
        expiresIn,
        isExpired
    });
});

/**
 * GET /devices
 * Page de gestion des appareils connectés via Keycloak
 * Architecture correcte: WebApp interroge Keycloak (pas device-app directement)
 */

/**
 * Helper function to fetch devices from Keycloak Account API
 */
async function fetchDevicesFromKeycloak(accessToken) {
    const axios = require('axios');
    const KEYCLOAK_BASE_URL = `https://${process.env.KC_HOSTNAME || 'localhost:8080'}`;
    const REALM = process.env.REALM || 'projetcis';

    console.log('[fetchDevices] KEYCLOAK_BASE_URL:', KEYCLOAK_BASE_URL);
    console.log('[fetchDevices] REALM:', REALM);
    console.log('[fetchDevices] Access Token présent:', accessToken ? 'OUI' : 'NON');

    try {
        const url = `${KEYCLOAK_BASE_URL}/realms/${REALM}/account/sessions/devices`;
        console.log('[fetchDevices] URL appelée:', url);

        // Appel à Keycloak Account API pour récupérer les sessions
        const response = await axios.get(url, {
            headers: {
                'Authorization': `Bearer ${accessToken}`
            },
            timeout: 5000
        });

        console.log('[fetchDevices] Réponse Keycloak status:', response.status);
        console.log('[fetchDevices] Nombre de devices bruts:', response.data.length);

        // Filtrer pour ne garder que les devices (client_id: devicecis)
        const devices = response.data.filter(device =>
            device.sessions && device.sessions.some(session =>
                session.clients && session.clients.some(client =>
                    client.clientId === 'devicecis'
                )
            )
        );

        console.log('✅ Devices récupérés depuis Keycloak:', devices.length);
        return devices;

    } catch (error) {
        console.error('⚠️ Erreur Keycloak Account API:', error.message);
        if (error.response) {
            console.error('   - Status:', error.response.status);
            console.error('   - Data:', error.response.data);
        }
        return [];
    }
}

router.get('/devices', refreshTokenIfNeeded, requireAuth, async (req, res) => {
    console.log('==============================================');
    console.log('[DEBUG /devices] Route appelée');
    console.log('[DEBUG /devices] req.session:', req.session ? 'EXISTS' : 'NULL');
    console.log('[DEBUG /devices] req.session.tokenSet:', req.session?.tokenSet ? 'EXISTS' : 'NULL');
    console.log('[DEBUG /devices] req.session.userinfo:', req.session?.userinfo ? 'EXISTS' : 'NULL');
    
    if (req.session?.userinfo) {
        console.log('[DEBUG /devices] Utilisateur:', req.session.userinfo.preferred_username);
    }
    
    try {
        console.log('[DEBUG /devices] Appel fetchDevicesFromKeycloak...');
        
        // Récupérer les devices depuis Keycloak Account API
        const devices = await fetchDevicesFromKeycloak(req.session.tokenSet.access_token);
        
        console.log('[DEBUG /devices] Devices récupérés:', devices.length);
        console.log('[DEBUG /devices] Rendu de la page devices.ejs...');

        // Construire l'URL de device-app depuis APP_URL
        const deviceAppUrl = `${process.env.APP_URL}/device`;
        console.log('[DEBUG /devices] Device App URL:', deviceAppUrl);

        res.render('pages/devices', {
            title: 'Mes Appareils',
            devices: devices,
            deviceAppUrl: deviceAppUrl  // ← AJOUTÉ
        });
        
        console.log('[DEBUG /devices] Page rendue avec succès ✅');
        console.log('==============================================');

    } catch (error) {
        console.error('==============================================');
        console.error('[ERROR /devices] Erreur détectée:', error.message);
        console.error('[ERROR /devices] Stack:', error.stack);
        console.error('==============================================');
        
        res.status(500).render('pages/error', {
            title: 'Erreur',
            message: error.message || 'Une erreur est survenue',
            error: process.env.NODE_ENV === 'development' ? error : {}
        });
    }
});

/**
 * GET /api/devices
 * API endpoint pour récupérer les devices en JSON (auto-refresh)
 */
router.get('/api/devices', refreshTokenIfNeeded, requireAuth, async (req, res) => {
    console.log('[API /devices] Appel API devices');
    
    try {
        // Récupérer les devices depuis Keycloak Account API
        const devices = await fetchDevicesFromKeycloak(req.session.tokenSet.access_token);

        res.json({
            success: true,
            devices: devices,
            timestamp: new Date().toISOString()
        });
        
        console.log('[API /devices] Réponse envoyée avec', devices.length, 'devices');
        
    } catch (error) {
        console.error('[API /devices] Erreur:', error.message);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

module.exports = router;

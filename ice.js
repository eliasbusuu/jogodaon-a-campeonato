// Servidores de conexão (WebRTC). STUN descobre o endereço; TURN retransmite quando a conexão direta é bloqueada
// (comum em dados móveis 4G/5G e Wi-Fi diferentes). Os TURN abaixo são públicos e gratuitos (podem ficar lentos/lotados).
// Para ficar estável, crie uma conta grátis em metered.ca, pegue seu usuário/senha TURN e troque abaixo.
export const PEER_OPTS = {
  config: {
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
      { urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443', 'turn:openrelay.metered.ca:443?transport=tcp'], username: 'openrelayproject', credential: 'openrelayproject' },
    ],
    iceCandidatePoolSize: 4,
  },
};

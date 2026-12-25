declare module "@novnc/novnc" {
  // noVNC não publica tipos; usamos só a API básica do RFB.
  const RFB: any;
  export default RFB;
}

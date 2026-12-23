// @napi-rs/canvas — нативный модуль Node.js, в Workers он не загружается.
// Обложку ссылки здесь готовит shareCover() из worker.js.
const unavailable=()=>{throw new Error('Canvas is not available in Workers')};
export const createCanvas=unavailable,loadImage=unavailable;

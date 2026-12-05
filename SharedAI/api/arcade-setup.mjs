import { createHandler } from './assist.mjs';

// Dedicated tokenless game setup. The private assist endpoint remains authenticated.
export default createHandler({arcadePublic:true});

// npm run key       makes a new master key for SECRET_KEY
import { randomBytes } from 'node:crypto';
console.log(randomBytes(32).toString('base64'));

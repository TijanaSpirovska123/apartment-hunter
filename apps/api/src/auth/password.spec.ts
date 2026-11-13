import { hashPassword, verifyPassword } from './password.js';

describe('argon2id passwords', () => {
  it('hashes to a PHC string and verifies only the right password', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=4\$[\w-]+\$[\w-]+$/);
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('wrong horse battery', hash)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same password')).not.toBe(await hashPassword('same password'));
  });

  it('never accepts a login-disabled or malformed hash', async () => {
    expect(await verifyPassword('anything', '!login-disabled')).toBe(false);
    expect(await verifyPassword('anything', '')).toBe(false);
  });
});

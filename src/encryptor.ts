import * as crypto from 'crypto';

export class IT600Encryptor {
  private static readonly IV = Buffer.from([
    0x88, 0xa6, 0xb0, 0x79, 0x5d, 0x85, 0xdb, 0xfc,
    0xe6, 0xe0, 0xb3, 0xe9, 0xa6, 0x29, 0x65, 0x4b
  ]);

  private readonly key: Buffer;

  constructor(euid: string) {
    const md5 = crypto.createHash('md5');
    md5.update(`Salus-${euid.toLowerCase()}`, 'utf8');
    const digest = md5.digest();
    const padding = Buffer.alloc(16, 0);
    this.key = Buffer.concat([digest, padding]);
  }

  public encrypt(plain: string): Buffer {
    const cipher = crypto.createCipheriv('aes-256-cbc', this.key, IT600Encryptor.IV);
    cipher.setAutoPadding(true); // PKCS7 is default
    let encrypted = cipher.update(plain, 'utf8');
    encrypted = Buffer.concat([encrypted, cipher.final()]);
    return encrypted;
  }

  public decrypt(cypher: Buffer): string {
    const decipher = crypto.createDecipheriv('aes-256-cbc', this.key, IT600Encryptor.IV);
    decipher.setAutoPadding(true);
    let decrypted = decipher.update(cypher);
    decrypted = Buffer.concat([decrypted, decipher.final()]);
    return decrypted.toString('utf8');
  }
}

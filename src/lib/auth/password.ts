import bcrypt from "bcryptjs";

export async function verifyOwnerPassphrase(
  plainPassphrase: string,
  passwordHash: string
): Promise<boolean> {
  if (!plainPassphrase || !passwordHash) {
    return false;
  }
  return bcrypt.compare(plainPassphrase, passwordHash);
}

export async function hashOwnerPassphrase(plainPassphrase: string): Promise<string> {
  return bcrypt.hash(plainPassphrase, 12);
}

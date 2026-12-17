declare module "bcryptjs" {
  const bcrypt: {
    hash(plain: string, rounds: number): Promise<string>;
    compare(plain: string, hash: string): Promise<boolean>;
  };
  export default bcrypt;
}

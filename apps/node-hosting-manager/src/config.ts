import { envLoader } from 'minahasa';

export type Config = ReturnType<typeof createConfig>;

const createConfig = () => {
  envLoader();

  return {
    host: process.env['LISTEN_HOST'] ?? '127.0.0.1',
    port: process.env['LISTEN_PORT'] ? parseInt(process.env['LISTEN_PORT'], 10) : 3000,
  };
};

export default createConfig;

import createApp from '../core/app.js';
import { type Config } from '../core/config.js';

const serve = async (config: Config) => {
  try {
    const app = createApp(config);

    await app.listen();
  } catch (error) {
    console.error(error);
  }
};

export default serve;

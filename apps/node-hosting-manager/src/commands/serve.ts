import createApp from '../app.js';
import { type Config } from '../config.js';

const serve = async (config: Config) => {
  try {
    const app = createApp(config);

    await app.listen();
  } catch (error) {
    console.error(error);
  }
};

export default serve;

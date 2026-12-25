import { Router } from 'minahasa';

const clientRouter = new Router();

clientRouter.get('/', (_, response) => {
  response.status(200).json({
    success: true,
    access: 'client',
  });
});

export default clientRouter;

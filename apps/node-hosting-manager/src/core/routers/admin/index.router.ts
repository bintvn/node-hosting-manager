import { Router } from 'minahasa';

const adminRouter = new Router();

adminRouter.get('/', (_, response) => {
  response.status(200).json({
    success: true,
    access: 'admin',
  });
});

export default adminRouter;

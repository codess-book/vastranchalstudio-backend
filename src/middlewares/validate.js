/**
 * Validates and replaces req.body / req.params / req.query with the parsed
 * (typed, defaulted, stripped) values from a zod schema.
 *
 *   router.post('/', validate({ body: createProductSchema }), controller.create)
 *
 * A failure throws a ZodError, which the error handler turns into a 422.
 */
export function validate(schemas) {
  return (req, _res, next) => {
    if (schemas.params) req.params = schemas.params.parse(req.params);
    if (schemas.body) req.body = schemas.body.parse(req.body);
    // req.query is a read-only getter in Express 5, so redefine it.
    if (schemas.query) {
      Object.defineProperty(req, 'query', {
        value: schemas.query.parse(req.query),
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
    next();
  };
}

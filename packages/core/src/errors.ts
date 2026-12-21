/** An error a person can act on. Anything else that is thrown reaches them only as "something went wrong". */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (what: string) =>
  new AppError(404, `${what.toUpperCase().replaceAll(' ', '_')}_NOT_FOUND`, `This ${what} does not exist.`);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
export const forbidden = (message = 'You do not have access to this.') => new AppError(403, 'FORBIDDEN', message);
export const signInNeeded = () => new AppError(401, 'SIGN_IN_NEEDED', 'Sign in to continue.');
export const invalid = (fields: Record<string, string>) =>
  new AppError(422, 'INVALID_INPUT', 'Check the highlighted fields.', fields);

export const PASSWORD_MIN_LENGTH = 8;

/**
 * Yêu cầu mật khẩu tối thiểu 8 ký tự, gồm ít nhất 1 chữ hoa, 1 chữ thường, 1 chữ số và 1 ký tự đặc biệt.
 */
export const PASSWORD_STRENGTH_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/;

export const PASSWORD_MIN_LENGTH_MESSAGE =
  'Mật khẩu phải có tối thiểu 8 ký tự';

export const PASSWORD_STRENGTH_MESSAGE =
  'Mật khẩu phải gồm ít nhất 1 chữ hoa, 1 chữ thường, 1 chữ số và 1 ký tự đặc biệt';

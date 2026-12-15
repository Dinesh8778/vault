// Separate token types keep refresh credentials out of the authorization path.
export const mobileAccessTokenPattern = /^vma_[A-Za-z0-9_-]{43}$/;
export const mobileRefreshTokenPattern = /^vmr_[A-Za-z0-9_-]{43}$/;

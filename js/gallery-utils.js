const GALLERY_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const GALLERY_UPLOAD_TYPES = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif'
};
const HEIC_UPLOAD_TYPES = new Set([
    'image/heic',
    'image/heif',
    'image/heic-sequence',
    'image/heif-sequence'
]);
const HEIC_CONVERTER_URL = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
let heicConverterPromise = null;

window.isHeicGalleryImage = function(file) {
    const extension = file.name.split('.').pop().toLowerCase();
    return HEIC_UPLOAD_TYPES.has(file.type.toLowerCase())
        || ['heic', 'heif', 'heics', 'heifs'].includes(extension);
};

window.isJpegGalleryImage = function(file) {
    const extension = file.name.split('.').pop().toLowerCase();
    return file.type.toLowerCase() === 'image/jpeg' || ['jpg', 'jpeg'].includes(extension);
};

window.getGalleryUploadError = function(file) {
    const isJpeg = window.isJpegGalleryImage(file);
    if (!GALLERY_UPLOAD_TYPES[file.type] && !isJpeg && !window.isHeicGalleryImage(file)) {
        return 'поддерживаются JPG, PNG, WebP, GIF, HEIC и HEIF';
    }
    if (file.size > GALLERY_MAX_UPLOAD_BYTES && !isJpeg) {
        return 'размер файла не должен превышать 10 МБ';
    }
    return '';
};

function loadHeicConverter() {
    if (typeof window.heic2any === 'function') return Promise.resolve(window.heic2any);
    if (!heicConverterPromise) {
        const loading = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = HEIC_CONVERTER_URL;
            script.async = true;
            script.onload = () => {
                if (typeof window.heic2any === 'function') resolve(window.heic2any);
                else reject(new Error('Не удалось загрузить конвертер HEIC. Проверьте подключение к интернету.'));
            };
            script.onerror = () => reject(new Error('Не удалось загрузить конвертер HEIC. Проверьте подключение к интернету.'));
            document.head.appendChild(script);
        });
        heicConverterPromise = loading.catch(error => {
            heicConverterPromise = null;
            throw error;
        });
    }
    return heicConverterPromise;
}

async function fitJpegToUploadLimit(blob) {
    if (blob.size <= GALLERY_MAX_UPLOAD_BYTES) return blob;

    const bitmap = await createImageBitmap(blob);
    let width = bitmap.width;
    let height = bitmap.height;
    let quality = 0.9;
    try {
        for (let attempt = 0; attempt < 12; attempt += 1) {
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(width));
            canvas.height = Math.max(1, Math.round(height));
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Не удалось подготовить JPG для загрузки.');
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const compressed = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
            if (!compressed) throw new Error('Не удалось сжать JPG для загрузки.');
            if (compressed.size <= GALLERY_MAX_UPLOAD_BYTES) return compressed;

            const scale = Math.min(0.9, Math.sqrt(GALLERY_MAX_UPLOAD_BYTES / compressed.size) * 0.9);
            width *= scale;
            height *= scale;
            quality = Math.max(0.62, quality - 0.04);
        }
    } finally {
        bitmap.close();
    }
    throw new Error('Не удалось уменьшить JPG до лимита 10 МБ.');
}

window.prepareGalleryUpload = async function(file) {
    const validationError = window.getGalleryUploadError(file);
    if (validationError) throw new Error(validationError);

    if (!window.isHeicGalleryImage(file)) {
        const extension = GALLERY_UPLOAD_TYPES[file.type] || 'jpg';
        const blob = window.isJpegGalleryImage(file) ? await fitJpegToUploadLimit(file) : file;
        return { blob, extension };
    }

    const convert = await loadHeicConverter();
    const converted = await convert({ blob: file, toType: 'image/jpeg', quality: 0.92 });
    const jpeg = Array.isArray(converted) ? converted[0] : converted;
    if (!jpeg || typeof jpeg.size !== 'number' || jpeg.type !== 'image/jpeg') {
        throw new Error('Не удалось преобразовать HEIC/HEIF в JPG.');
    }
    return { blob: await fitJpegToUploadLimit(jpeg), extension: 'jpg' };
};

window.createGalleryThumbnail = async function(file) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 480 / bitmap.height, 640 / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) {
        bitmap.close();
        throw new Error('Не удалось подготовить превью.');
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!blob) throw new Error('Не удалось создать превью.');
    return blob;
};

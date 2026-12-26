// Галерея телефона - обычный выбор файла.
// @ts-nocheck
export const launchImageLibrary = () =>
  new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.oncancel = () => resolve({didCancel: true});
    input.onchange = () => {
      const file = input.files[0];
      if (!file) return resolve({didCancel: true});
      const reader = new FileReader();
      reader.onload = () => {
        const uri = String(reader.result);
        resolve({assets: [{uri, base64: uri.split(',')[1], type: file.type, fileSize: file.size}]});
      };
      reader.onerror = () => resolve({errorCode: 'others', errorMessage: 'Картинка не прочиталась'});
      reader.readAsDataURL(file);
    };
    input.click();
  });

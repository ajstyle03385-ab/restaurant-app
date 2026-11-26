import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validatePhotoFile, photoDimensions } from '../src/admin/menu-photo.ts'
import { initialData, dataSchema } from '../src/admin/model.ts'
test('allows common photos and rejects oversized, empty and unsupported files',()=>{for(const type of ['image/jpeg','image/png','image/webp'])assert.equal(validatePhotoFile({type,size:1000}),null);for(const file of [{type:'image/svg+xml',size:100},{type:'image/jpeg',size:0},{type:'image/png',size:6*1024*1024}])assert.ok(validatePhotoFile(file))})
test('resizes photos without distorting their aspect ratio or enlarging small photos',()=>{assert.deepEqual(photoDimensions(1600,1200),{width:640,height:480});assert.deepEqual(photoDimensions(300,600),{width:300,height:600});assert.deepEqual(photoDimensions(1200,1600),{width:480,height:640});assert.throws(()=>photoDimensions(10000,10000));assert.throws(()=>photoDimensions(0,10))})
test('photo data survives local record serialization and removal',()=>{const data=initialData();data.records.menu[0].values.photo='data:image/jpeg;base64,test';const restored=dataSchema.parse(JSON.parse(JSON.stringify(data)));assert.equal(restored.records.menu[0].values.photo,data.records.menu[0].values.photo);restored.records.menu[0].values.photo='';assert.equal(dataSchema.parse(restored).records.menu[0].values.photo,'')})

import { v2 as cloudinary } from "cloudinary";
import fs from "fs";
import path from "path";

// Configure Cloudinary
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

// Safe file deletion
const safeDelete = (filePath) => {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log("Temp file deleted:", filePath);
    } else {
      console.log("Temp file already deleted or not found:", filePath);
    }
  } catch (err) {
    console.error("Error deleting temp file:", err.message);
  }
};

const uploadOnCloudinary = async (localFilePath) => {
  if (!localFilePath) return null;
  try {
    const fileExtension = localFilePath.split('.').pop().toLowerCase();
    const isVideo = ['mp4', 'avi', 'mov', 'wmv'].includes(fileExtension);

    let uploadOptions = {
      resource_type: isVideo ? "video" : "image",
    };

    if (isVideo) {
      uploadOptions.eager = [{ streaming_profile: "full_hd", format: "m3u8" }];
      uploadOptions.eager_async = true;
      uploadOptions.eager_notification_url = "http://localhost:9000"; // Replace with your endpoint
    }

    const response = await cloudinary.uploader.upload(localFilePath, uploadOptions);

    // Safely delete temp file after upload
    safeDelete(localFilePath);

    console.log("Cloudinary response:", response);

    let result = {
      url: response.url,
      publicId: response.public_id,
    };

    // For videos, include HLS (m3u8) URL
    if (isVideo && response.eager && response.eager[0]) {
      result.hlsUrl = response.eager[0].secure_url;
      result.duration = response.duration;
      console.log("HLS URL:", result.hlsUrl);
    }

    return result;
  } catch (error) {
    console.error("Error uploading file to Cloudinary:", error);
    // Safely delete even on error
    safeDelete(localFilePath);
    return null;
  }
};

// Function to delete file from Cloudinary
const destoryOnCloudinary = async (publicId) => {
  if (!publicId) return null;
  try {
    const response = await cloudinary.uploader.destroy(publicId);
    console.log("File deleted from Cloudinary:", response);
    return response;
  } catch (error) {
    console.error("Error deleting file from Cloudinary:", error);
    return null;
  }
};

export { uploadOnCloudinary, destoryOnCloudinary };

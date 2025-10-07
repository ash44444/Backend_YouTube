import mongoose, { isValidObjectId } from "mongoose";
import { Video } from "../models/video.model.js";
import { User } from "../models/user.model.js";
import { Like } from "../models/like.model.js";
import { Playlist } from "../models/playlist.model.js";
import { Comment } from "../models/comment.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { uploadOnCloudinary, destoryOnCloudinary } from "../utils/cloudinary.js";
import fs from "fs";

// ----------- GET ALL VIDEOS ----------------
const getAllVideos = asyncHandler(async (req, res) => {
  const { userId } = req.query;
  let filters = { isPublished: true };
  if (isValidObjectId(userId)) filters.owner = new mongoose.Types.ObjectId(userId);

  const pipeline = [
    { $match: filters },
    { $sort: { createdAt: -1 } },
    {
      $lookup: {
        from: "users",
        localField: "owner",
        foreignField: "_id",
        as: "owner",
        pipeline: [{ $project: { username: 1, fullName: 1, avatar: 1 } }],
      },
    },
    { $unwind: "$owner" },
  ];

  const allVideos = await Video.aggregate(pipeline);
  return res.status(200).json(new ApiResponse(200, allVideos, "All videos sent"));
});

// ----------- PUBLISH VIDEO ----------------
const publishAVideo = asyncHandler(async (req, res) => {
  const { title, description } = req.body;
  if (!title) throw new ApiError(400, "Title is required");

  const videoFileLocalPath = req.files?.videoFile?.[0]?.path;
  const thumbnailLocalPath = req.files?.thumbnail?.[0]?.path;

  if (!videoFileLocalPath) throw new ApiError(400, "Video file is required");
  if (!thumbnailLocalPath) throw new ApiError(400, "Thumbnail file is required");

  const videoFile = await uploadOnCloudinary(videoFileLocalPath);
  const thumbnailFile = await uploadOnCloudinary(thumbnailLocalPath);

  if (!videoFile || !thumbnailFile) throw new ApiError(500, "Error uploading files");

  const video = await Video.create({
    videoFile: videoFile.hlsUrl,
    title,
    description: description || "",
    duration: videoFile.duration,
    thumbnail: thumbnailFile.url,
    owner: req.user?._id,
  });

  return res.status(200).json(new ApiResponse(200, video, "Video published successfully"));
});

// ----------- GET VIDEO BY ID ----------------
const getVideoById = asyncHandler(async (req, res) => {
  const { videoId } = req.params;
  if (!isValidObjectId(videoId)) throw new ApiError(400, "Invalid video id");

  const video = await Video.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(videoId), isPublished: true } },
    {
      $lookup: {
        from: "likes",
        localField: "_id",
        foreignField: "video",
        as: "likes",
        pipeline: [{ $match: { liked: true } }, { $group: { _id: "$liked", likeOwners: { $push: "$likedBy" } } }],
      },
    },
    {
      $lookup: {
        from: "likes",
        localField: "_id",
        foreignField: "video",
        as: "dislikes",
        pipeline: [{ $match: { liked: false } }, { $group: { _id: "$liked", dislikeOwners: { $push: "$likedBy" } } }],
      },
    },
    {
      $addFields: {
        likes: { $ifNull: [{ $first: "$likes.likeOwners" }, []] },
        dislikes: { $ifNull: [{ $first: "$dislikes.dislikeOwners" }, []] },
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "owner",
        foreignField: "_id",
        as: "owner",
        pipeline: [{ $project: { username: 1, fullName: 1, avatar: 1 } }],
      },
    },
    { $unwind: "$owner" },
    {
      $project: {
        videoFile: 1,
        title: 1,
        description: 1,
        duration: 1,
        thumbnail: 1,
        views: 1,
        owner: 1,
        createdAt: 1,
        updatedAt: 1,
        totalLikes: { $size: "$likes" },
        totalDisLikes: { $size: "$dislikes" },
        isLiked: { $in: [req.user?._id, "$likes"] },
        isDisLiked: { $in: [req.user?._id, "$dislikes"] },
      },
    },
  ]);

  if (!video.length) throw new ApiError(400, "No video found");
  return res.status(200).json(new ApiResponse(200, video[0], "Video sent successfully"));
});

// ----------- UPDATE VIDEO ----------------
const updateVideo = asyncHandler(async (req, res) => {
  const { videoId } = req.params;
  const { title, description } = req.body;

  if (!videoId) throw new ApiError(400, "Video ID is missing");
  if (!title || !description) throw new ApiError(400, "Title and description are required");

  const video = await Video.findById(videoId);
  if (!video) throw new ApiError(400, "Video not found");

  // Update thumbnail if new file is uploaded
  if (req.files?.thumbnail?.[0]?.path) {
    const oldThumbnailPublicId = video.thumbnail.split("/").pop().split(".")[0];
    await destoryOnCloudinary(oldThumbnailPublicId);

    const uploadedThumbnail = await uploadOnCloudinary(req.files.thumbnail[0].path);
    video.thumbnail = uploadedThumbnail.url;
  }

  // Update video file if new file is uploaded
  if (req.files?.videoFile?.[0]?.path) {
    const oldVideoPublicId = video.videoFile.split("/").pop().split(".")[0];
    await destoryOnCloudinary(oldVideoPublicId);

    const uploadedVideo = await uploadOnCloudinary(req.files.videoFile[0].path);
    video.videoFile = uploadedVideo.hlsUrl;
    video.duration = uploadedVideo.duration;
  }

  // Update title and description
  video.title = title;
  video.description = description;

  const updatedVideo = await video.save();
  return res.status(200).json(new ApiResponse(200, updatedVideo, "Video updated successfully"));
});

// ----------- DELETE VIDEO ----------------
const deleteVideo = asyncHandler(async (req, res) => {
  const { videoId } = req.params;
  if (!isValidObjectId(videoId)) throw new ApiError(400, "Video ID not found");

  const video = await Video.findByIdAndDelete(videoId);
  if (!video) throw new ApiError(400, "Video not found");

  // Delete files from cloudinary
  const thumbnailPublicId = video.thumbnail.split("/").pop().split(".")[0];
  await destoryOnCloudinary(thumbnailPublicId);
  const videoPublicId = video.videoFile.split("/").pop().split(".")[0];
  await destoryOnCloudinary(videoPublicId);

  // Delete likes, comments, playlist references
  await Like.deleteMany({ video: video._id });
  const videoComments = await Comment.find({ video: video._id });
  const commentIds = videoComments.map((c) => c._id);
  await Like.deleteMany({ comment: { $in: commentIds } });
  await Comment.deleteMany({ video: video._id });
  await Playlist.updateMany({}, { $pull: { videos: video._id } });

  return res.status(200).json(new ApiResponse(200, [], "Video deleted successfully"));
});

// ----------- TOGGLE PUBLISH STATUS ----------------
const togglePublishStatus = asyncHandler(async (req, res) => {
  const { videoId } = req.params;
  const video = await Video.findById(videoId);
  if (!video) throw new ApiError(400, "Video not found");

  video.isPublished = !video.isPublished;
  await video.save();
  return res.json(new ApiResponse(200, video, "Video publish status updated"));
});

// ----------- UPDATE VIEW ----------------
const updateView = asyncHandler(async (req, res) => {
  const { videoId } = req.params;
  if (!isValidObjectId(videoId)) throw new ApiError(400, "Video ID required");

  const video = await Video.findById(videoId);
  if (!video) throw new ApiError(400, "Video not found");

  video.views += 1;
  const updatedVideo = await video.save();

  let watchHistory;
  if (req.user) {
    watchHistory = await User.findByIdAndUpdate(
      req.user._id,
      { $push: { watchHistory: video._id } },
      { new: true }
    );
  }

  return res.status(200).json(
    new ApiResponse(200, { isSuccess: true, views: updatedVideo.views, watchHistory }, "Video views updated successfully")
  );
});

export {
  getAllVideos,
  publishAVideo,
  getVideoById,
  updateVideo,
  deleteVideo,
  togglePublishStatus,
  updateView,
};
